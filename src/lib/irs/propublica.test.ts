import { describe, expect, it, vi } from 'vitest';
import {
  createRateLimiter,
  FakeEnrichmentStore,
  fetchOrganization,
  parseOrganizationResponse,
  planEnrichment,
  ProPublicaError,
  propublicaApiUrl,
  propublicaOrganizationUrl,
  runEnrichment,
  type EnrichmentCandidate,
  type ProPublicaOrganization,
} from './propublica';

const NOW = new Date('2026-10-27T12:00:00.000Z');
const NEW_WEST = '770406042';
const STARTUP_VENTURA = '392204612';

/** The shape of organizations/<ein>.json, with the fields the parser reads. */
const SAMPLE = {
  organization: {
    id: 770406042,
    ein: 770406042,
    name: 'New West Symphony Association',
    city: 'Thousand Oaks',
    state: 'CA',
    ntee_code: 'A680',
    revenue_amount: 1916153,
    tax_period: '2024-12-01',
  },
  filings_with_data: [
    {
      tax_prd: 202312,
      tax_prd_yr: 2023,
      formtype: 0,
      pdf_url: 'https://projects.propublica.org/nonprofits/download-filing?path=2023.pdf',
      totrevenue: 1700000,
      totfuncexpns: 1650000,
    },
    {
      tax_prd: 202412,
      tax_prd_yr: 2024,
      formtype: 0,
      pdf_url: 'https://projects.propublica.org/nonprofits/download-filing?path=2024.pdf',
      totrevenue: 1916153,
      totfuncexpns: 1800000,
    },
  ],
  filings_without_data: [
    {
      tax_prd: 202512,
      tax_prd_yr: 2025,
      formtype: '990',
      formtype_str: '990',
      pdf_url: 'https://projects.propublica.org/nonprofits/download-filing?path=2025.pdf',
    },
  ],
  data_source: 'ProPublica Nonprofit Explorer',
};

type FakeResponse = { status: number; body?: unknown; headers?: Record<string, string> };

function fakeFetch(responses: FakeResponse[]) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const impl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const next = responses.shift();
    if (!next) throw new Error('no fake response left');
    const headers = new Headers(next.headers ?? {});
    if (next.status === 200) {
      headers.set('content-type', 'application/json');
      return new Response(JSON.stringify(next.body ?? {}), { status: 200, headers });
    }
    return new Response('', { status: next.status, statusText: 'Status', headers });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

const immediate = { limiter: { wait: async () => {} }, sleep: vi.fn(async () => {}) };

describe('parseOrganizationResponse', () => {
  it('reads the latest filing with data and the organization page URL', () => {
    const parsed = parseOrganizationResponse(NEW_WEST, SAMPLE);
    expect(parsed).toEqual<ProPublicaOrganization>({
      ein: NEW_WEST,
      name: 'New West Symphony Association',
      url: 'https://projects.propublica.org/nonprofits/organizations/770406042',
      taxPeriod: '202412',
      totalRevenue: 1_916_153,
      filingUrl: 'https://projects.propublica.org/nonprofits/download-filing?path=2024.pdf',
      filingsWithData: 2,
      filingsWithoutData: 1,
    });
  });

  it('falls back to filings without data for the period and the link', () => {
    const parsed = parseOrganizationResponse(NEW_WEST, {
      organization: { name: 'X' },
      filings_with_data: [],
      filings_without_data: SAMPLE.filings_without_data,
    });
    expect(parsed.taxPeriod).toBe('202512');
    expect(parsed.totalRevenue).toBeNull();
    expect(parsed.filingUrl).toBe(
      'https://projects.propublica.org/nonprofits/download-filing?path=2025.pdf',
    );
  });

  it('tolerates missing lists, string periods and a revenue that is not a number', () => {
    const parsed = parseOrganizationResponse(NEW_WEST, {
      organization: {},
      filings_with_data: [{ tax_prd: '202306', totrevenue: 'n/a' }, { tax_prd: 'soon' }, 'junk'],
    });
    expect(parsed.name).toBeNull();
    expect(parsed.taxPeriod).toBe('202306');
    expect(parsed.totalRevenue).toBeNull();
    expect(parsed.filingUrl).toBeNull();
    expect(parsed.filingsWithData).toBe(2);
    expect(parsed.filingsWithoutData).toBe(0);
  });

  it('rejects a payload that is not an object', () => {
    expect(() => parseOrganizationResponse(NEW_WEST, 'nope')).toThrow(ProPublicaError);
  });
});

describe('fetchOrganization', () => {
  it('requests the v2 organization endpoint with the user agent and parses the body', async () => {
    const { impl, calls } = fakeFetch([{ status: 200, body: SAMPLE }]);
    const result = await fetchOrganization('77-0406042', {
      ...immediate,
      fetch: impl,
      userAgent: 'vcn test',
    });
    expect(result?.totalRevenue).toBe(1_916_153);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(propublicaApiUrl(NEW_WEST));
    expect(calls[0].url).toBe(
      'https://projects.propublica.org/nonprofits/api/v2/organizations/770406042.json',
    );
    expect(new Headers(calls[0].init?.headers).get('user-agent')).toBe('vcn test');
    expect(propublicaOrganizationUrl(NEW_WEST)).toBe(
      'https://projects.propublica.org/nonprofits/organizations/770406042',
    );
  });

  it('returns null on 404', async () => {
    const { impl } = fakeFetch([{ status: 404 }]);
    expect(await fetchOrganization(NEW_WEST, { ...immediate, fetch: impl })).toBeNull();
  });

  it('retries a 429 after Retry-After seconds, then after a doubling backoff', async () => {
    const sleep = vi.fn(async () => {});
    const { impl, calls } = fakeFetch([
      { status: 429, headers: { 'retry-after': '3' } },
      { status: 429 },
      { status: 200, body: SAMPLE },
    ]);
    const result = await fetchOrganization(NEW_WEST, {
      limiter: immediate.limiter,
      sleep,
      fetch: impl,
      backoffMs: 500,
    });
    expect(result?.taxPeriod).toBe('202412');
    expect(calls).toHaveLength(3);
    expect(sleep.mock.calls).toEqual([[3000], [1000]]);
  });

  it('gives up after the retries with a typed error', async () => {
    const { impl, calls } = fakeFetch([{ status: 429 }, { status: 429 }, { status: 429 }]);
    const error = await fetchOrganization(NEW_WEST, {
      ...immediate,
      fetch: impl,
      retries: 2,
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProPublicaError);
    expect((error as ProPublicaError).status).toBe(429);
    expect((error as ProPublicaError).ein).toBe(NEW_WEST);
    expect(calls).toHaveLength(3);
  });

  it('throws a typed error on any other failure', async () => {
    const { impl } = fakeFetch([{ status: 500 }]);
    await expect(fetchOrganization(NEW_WEST, { ...immediate, fetch: impl })).rejects.toMatchObject({
      name: 'ProPublicaError',
      status: 500,
    });
    const broken = vi.fn(async () => {
      throw new Error('socket hang up');
    }) as unknown as typeof fetch;
    await expect(
      fetchOrganization(NEW_WEST, { ...immediate, fetch: broken }),
    ).rejects.toMatchObject({
      name: 'ProPublicaError',
      status: null,
      message: 'Request to ProPublica failed: socket hang up',
    });
    await expect(fetchOrganization('1234567890', { ...immediate })).rejects.toThrow(
      /Not a nine-digit EIN/,
    );
  });

  it('waits for the limiter before every request', async () => {
    const wait = vi.fn(async () => {});
    const { impl } = fakeFetch([{ status: 429 }, { status: 200, body: SAMPLE }]);
    await fetchOrganization(NEW_WEST, { limiter: { wait }, sleep: async () => {}, fetch: impl });
    expect(wait).toHaveBeenCalledTimes(2);
  });
});

describe('createRateLimiter', () => {
  it('spaces calls by the minimum interval on a fake clock', async () => {
    let clock = 10_000;
    const sleep = vi.fn(async (ms: number) => {
      clock += ms;
    });
    const limiter = createRateLimiter({ minIntervalMs: 1000, now: () => clock, sleep });
    await limiter.wait();
    expect(sleep).not.toHaveBeenCalled();
    clock += 250;
    await limiter.wait();
    expect(sleep).toHaveBeenCalledWith(750);
    clock += 5000;
    await limiter.wait();
    expect(sleep).toHaveBeenCalledTimes(1);
  });
});

function candidate(overrides: Partial<EnrichmentCandidate> = {}): EnrichmentCandidate {
  return {
    id: 'id-1',
    ein: NEW_WEST,
    name: 'New West Symphony Association',
    revenue_amount: 1_916_153,
    revenue_tax_period: '202412',
    revenue_source: 'irs_bmf',
    propublica_checked_at: null,
    ...overrides,
  };
}

const found = parseOrganizationResponse(NEW_WEST, SAMPLE);

describe('planEnrichment', () => {
  it('only records the look when ProPublica does not list the EIN', () => {
    const plan = planEnrichment(candidate(), null, NOW);
    expect(plan.replacesRevenue).toBe(false);
    expect(plan.update).toEqual({ propublica_checked_at: NOW.toISOString() });
  });

  it('records the look and the page when there is no filing with revenue', () => {
    const plan = planEnrichment(candidate(), { ...found, totalRevenue: null }, NOW);
    expect(plan.replacesRevenue).toBe(false);
    expect(plan.update).toEqual({
      propublica_checked_at: NOW.toISOString(),
      propublica_url: found.url,
    });
  });

  it('replaces the revenue when the IRS revenue is null', () => {
    const plan = planEnrichment(
      candidate({ revenue_amount: null, revenue_tax_period: null }),
      found,
      NOW,
    );
    expect(plan.replacesRevenue).toBe(true);
    expect(plan.update).toEqual({
      propublica_checked_at: NOW.toISOString(),
      propublica_url: found.url,
      revenue_amount: 1_916_153,
      revenue_band: '$1M to $5M',
      revenue_source: 'propublica',
      revenue_tax_period: '202412',
    });
  });

  it('replaces the revenue only when the filing is newer than the stored tax period', () => {
    expect(
      planEnrichment(candidate({ revenue_tax_period: '202312' }), found, NOW).replacesRevenue,
    ).toBe(true);
    expect(
      planEnrichment(candidate({ revenue_tax_period: '202412' }), found, NOW).replacesRevenue,
    ).toBe(false);
    expect(
      planEnrichment(candidate({ revenue_tax_period: '202506' }), found, NOW).replacesRevenue,
    ).toBe(false);
    const unknownPeriod = planEnrichment(candidate({ revenue_tax_period: null }), found, NOW);
    expect(unknownPeriod.replacesRevenue).toBe(false);
    expect(unknownPeriod.reason).toMatch(/no tax period to compare/);
  });

  it('bands a small revenue the way the IRS import does', () => {
    const plan = planEnrichment(
      candidate({ revenue_amount: null }),
      { ...found, totalRevenue: 12_000 },
      NOW,
    );
    expect(plan.update.revenue_band).toBe('Small organization');
  });
});

describe('runEnrichment', () => {
  const rows = [
    { ...candidate({ id: 'a', ein: NEW_WEST, revenue_tax_period: '202312' }), ruling_year: 1996 },
    {
      ...candidate({
        id: 'b',
        ein: STARTUP_VENTURA,
        name: 'Startup Ventura',
        revenue_amount: 0,
        revenue_tax_period: '202606',
      }),
      ruling_year: 2025,
    },
    {
      ...candidate({
        id: 'c',
        ein: '100000001',
        name: 'Oxnard Learning Center',
        revenue_amount: null,
        revenue_tax_period: null,
      }),
      ruling_year: 2010,
    },
    {
      ...candidate({
        id: 'd',
        ein: '100000002',
        name: 'Checked Recently',
        propublica_checked_at: '2026-10-20T00:00:00.000Z',
      }),
      ruling_year: 2030,
    },
  ];
  const lookups: Record<string, ProPublicaOrganization | null | Error> = {
    [NEW_WEST]: found,
    [STARTUP_VENTURA]: null,
    '100000001': parseOrganizationResponse('100000001', {
      filings_with_data: [{ tax_prd: 202306, totrevenue: 48_000 }],
    }),
    '100000002': new Error('must not be looked up'),
  };
  const lookup = async (ein: string) => {
    const value = lookups[ein];
    if (value instanceof Error) throw value;
    return value;
  };

  it('looks up newest ruling first, skips recent checks and writes each plan', async () => {
    const store = new FakeEnrichmentStore(rows);
    const lines: string[] = [];
    const result = await runEnrichment({
      store,
      lookup,
      limit: null,
      offset: 0,
      dryRun: false,
      log: (line) => lines.push(line),
      now: NOW,
    });
    expect(result).toMatchObject({
      examined: 3,
      replaced: 2,
      checkedOnly: 1,
      notFound: 1,
      failed: 0,
    });
    expect(store.updates.map((u) => u.id)).toEqual(['b', 'c', 'a']);
    expect(store.rows.get('a')).toMatchObject({
      revenue_amount: 1_916_153,
      revenue_source: 'propublica',
      revenue_tax_period: '202412',
      propublica_url: found.url,
      propublica_checked_at: NOW.toISOString(),
    });
    expect(store.rows.get('b')).toMatchObject({
      revenue_amount: 0,
      revenue_source: 'irs_bmf',
      propublica_checked_at: NOW.toISOString(),
    });
    expect(store.rows.get('b')?.propublica_url).toBeUndefined();
    expect(store.rows.get('c')).toMatchObject({
      revenue_amount: 48_000,
      revenue_band: 'Small organization',
      revenue_source: 'propublica',
      revenue_tax_period: '202306',
    });
    expect(store.rows.get('d')?.propublica_checked_at).toBe('2026-10-20T00:00:00.000Z');
    expect(lines[0]).toMatch(/^3 organizations to look up/);
    expect(lines.at(-1)).toMatch(
      /^Done: 3 looked up, 2 revenue replaced, 1 unchanged, 1 not listed, 0 failed/,
    );
  });

  it('writes nothing on a dry run and says what it would change', async () => {
    const store = new FakeEnrichmentStore(rows);
    const lines: string[] = [];
    const result = await runEnrichment({
      store,
      lookup,
      limit: 2,
      offset: 0,
      dryRun: true,
      log: (line) => lines.push(line),
      now: NOW,
    });
    expect(result.examined).toBe(2);
    expect(result.replaced).toBe(1);
    expect(result.changes.map((c) => c.ein)).toEqual(['100000001']);
    expect(store.updates).toEqual([]);
    expect(lines.some((line) => /would replace revenue/.test(line))).toBe(true);
  });

  it('resumes from an offset', async () => {
    const store = new FakeEnrichmentStore(rows);
    const result = await runEnrichment({
      store,
      lookup,
      limit: null,
      offset: 2,
      dryRun: false,
      log: () => {},
      now: NOW,
    });
    expect(result.examined).toBe(1);
    expect(store.updates.map((u) => u.id)).toEqual(['a']);
  });

  it('leaves a failed lookup unchecked so the next run retries it', async () => {
    const store = new FakeEnrichmentStore(rows);
    const lines: string[] = [];
    const result = await runEnrichment({
      store,
      lookup: async (ein) => {
        if (ein === NEW_WEST) throw new ProPublicaError('ProPublica answered 500', ein, 500);
        return lookup(ein);
      },
      limit: null,
      offset: 0,
      dryRun: false,
      log: (line) => lines.push(line),
      now: NOW,
    });
    expect(result.failed).toBe(1);
    expect(store.rows.get('a')?.propublica_checked_at).toBeNull();
    expect(
      lines.some((line) => /770406042 .*lookup failed, ProPublica answered 500/.test(line)),
    ).toBe(true);
  });
});

// Runs only on request, against the live API, for the New West Symphony and Startup Ventura EINs.
describe.skipIf(!process.env.RUN_NETWORK_TESTS)('ProPublica live', () => {
  it('lists New West Symphony and Startup Ventura', async () => {
    const limiter = createRateLimiter();
    for (const ein of [NEW_WEST, STARTUP_VENTURA]) {
      const result = await fetchOrganization(ein, { limiter, userAgent: 'vcnonprofits.org test' });
      expect(result, ein).not.toBeNull();
      expect(result?.url).toBe(propublicaOrganizationUrl(ein));
    }
  }, 30_000);
});

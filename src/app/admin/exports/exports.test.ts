// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  createAdminClient: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth/session', () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }));

import { redirect } from 'next/navigation';

import { MEMBERS_HEADER, PROSPECTS_HEADER } from '@/lib/admin/exports';
import { eqValue, fakeSupabase, type RecordedCall } from '@/lib/admin/test-helpers';
import { site } from '@/config/site';

import { GET as getMembers } from './members.csv/route';
import { GET as getProspects } from './prospects.csv/route';

const ADMIN = { id: 'admin-1', role: 'admin', email: 'admin@example.org' };
const MEMBER = { id: 'member-1', role: 'member', email: 'member@example.org' };

const PROSPECTS = [
  {
    ein: '770000001',
    name: 'Food Share',
    slug: 'food-share-oxnard',
    city_normalized: 'Oxnard',
    website: 'https://foodshare.example.org',
    phone: '+1 805 555 0100',
    revenue_band: '$1M to $5M',
    cause_areas: ['basic_needs', 'health'],
  },
  {
    ein: '770000002',
    name: '=HYPERLINK("https://evil.example","Click")',
    slug: 'formula-org-ventura',
    city_normalized: null,
    website: null,
    phone: null,
    revenue_band: null,
    cause_areas: [],
  },
];

/** A browser download, or with router headers a request from the Next.js client router. */
function request(headers: Record<string, string> = {}): Request {
  return new Request('https://vcnonprofits.org/admin/exports/file.csv', { headers });
}

function lines(text: string): string[] {
  return text.split('\r\n').filter((line) => line.length > 0);
}

beforeEach(() => {
  mocks.requireAdmin.mockReset();
  mocks.createAdminClient.mockReset();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-28T18:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe.each([
  ['prospects.csv', getProspects],
  ['members.csv', getMembers],
])('GET /admin/exports/%s gate', (_name, GET) => {
  it('redirects someone who is not an admin, through requireAdmin', async () => {
    mocks.requireAdmin.mockImplementation(async () => redirect('/'));
    await expect(GET(request())).rejects.toMatchObject({
      digest: expect.stringContaining('NEXT_REDIRECT'),
    });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it.each([
    ['a prefetch', { RSC: '1', 'Next-Router-Prefetch': '1' }],
    ['a segment prefetch', { RSC: '1', 'Next-Router-Segment-Prefetch': '/_tree' }],
    ['a client navigation', { RSC: '1' }],
  ])(
    'answers %s from the Next.js router with an empty 204 and runs nothing',
    async (_label, headers) => {
      mocks.requireAdmin.mockResolvedValue(ADMIN);
      const response = await GET(request(headers));
      expect(response.status).toBe(204);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect(await response.text()).toBe('');
      expect(mocks.requireAdmin).not.toHaveBeenCalled();
      expect(mocks.createAdminClient).not.toHaveBeenCalled();
    },
  );

  it('answers 403 if a non-admin profile ever gets past requireAdmin', async () => {
    mocks.requireAdmin.mockResolvedValue(MEMBER);
    const response = await GET(request());
    expect(response.status).toBe(403);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('answers 200 with the preview notice when Supabase is not configured, like the pages', async () => {
    mocks.requireAdmin.mockResolvedValue(null);
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    expect(response.headers.get('Content-Disposition')).toBeNull();
    expect(await response.text()).toContain(
      'Admin needs a Supabase project. This preview has none.',
    );
  });

  it('answers 503 when the service role key is missing', async () => {
    mocks.requireAdmin.mockResolvedValue(ADMIN);
    mocks.createAdminClient.mockReturnValue(null);
    const response = await GET(request());
    expect(response.status).toBe(503);
  });

  it('answers 500, not a broken file, when the first read fails', async () => {
    mocks.requireAdmin.mockResolvedValue(ADMIN);
    mocks.createAdminClient.mockReturnValue(
      fakeSupabase(() => ({ error: { message: 'timeout' } })).client,
    );
    const response = await GET(request());
    expect(response.status).toBe(500);
    expect(response.headers.get('Content-Type')).toContain('text/plain');
  });
});

describe('GET /admin/exports/prospects.csv', () => {
  it('streams every unverified public organization with the header in order', async () => {
    mocks.requireAdmin.mockResolvedValue(ADMIN);
    const fake = fakeSupabase((call) =>
      call.kind === 'query' && call.table === 'organizations' ? { data: PROSPECTS } : undefined,
    );
    mocks.createAdminClient.mockReturnValue(fake.client);

    const response = await getProspects(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="vcn-prospects-2026-10-28.csv"',
    );
    expect(mocks.requireAdmin).toHaveBeenCalledWith('/admin/exports');

    const text = await response.text();
    const [header, first, second] = lines(text);
    expect(PROSPECTS_HEADER).toEqual([
      'ein',
      'name',
      'city',
      'website',
      'phone',
      'revenue_band',
      'cause_areas',
      'profile_url',
      'claim_url',
    ]);
    expect(header).toBe(PROSPECTS_HEADER.map((column) => `"${column}"`).join(','));
    expect(first).toBe(
      [
        '"77-0000001"',
        '"Food Share"',
        '"Oxnard"',
        '"https://foodshare.example.org"',
        `"'+1 805 555 0100"`,
        '"$1M to $5M"',
        '"Food, housing and crisis;Health"',
        `"${site.url}/directory/food-share-oxnard"`,
        `"${site.url}/claim/food-share-oxnard"`,
      ].join(','),
    );
    // A name that would run as a formula is written as text, its quotes doubled.
    expect(
      second.startsWith(`"77-0000002","'=HYPERLINK(""https://evil.example"",""Click"")"`),
    ).toBe(true);
    expect(text.endsWith('\r\n')).toBe(true);

    const read = fake.calls[0] as Extract<RecordedCall, { kind: 'query' }>;
    expect(read.table).toBe('organizations');
    expect(eqValue(read, 'verified')).toBe(false);
    expect(eqValue(read, 'irs_status')).toBe('active');
    // An organization an admin hid or merged has no public profile, so it is not a prospect.
    expect(eqValue(read, 'admin_hidden')).toBe(false);
  });

  it('pages through the table until a short page', async () => {
    mocks.requireAdmin.mockResolvedValue(ADMIN);
    const full = Array.from({ length: 1000 }, (_, index) => ({
      ...PROSPECTS[0],
      ein: String(100000000 + index),
      slug: `org-${index}`,
    }));
    let page = 0;
    const fake = fakeSupabase(() => ({ data: page++ === 0 ? full : [PROSPECTS[0]] }));
    mocks.createAdminClient.mockReturnValue(fake.client);

    const text = await (await getProspects(request())).text();
    expect(lines(text)).toHaveLength(1 + 1000 + 1);
    const ranges = fake.calls.map((call) =>
      call.kind === 'query' ? call.modifiers.find((m) => m.method === 'range')?.args : null,
    );
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });
});

describe('GET /admin/exports/members.csv', () => {
  it('lists every membership with its organization and the claimant email, by name', async () => {
    mocks.requireAdmin.mockResolvedValue(ADMIN);
    const fake = fakeSupabase((call) => {
      if (call.kind !== 'query') return undefined;
      if (call.table === 'memberships') {
        return {
          data: [
            {
              org_id: 'o2',
              tier: 'founding',
              status: 'comped',
              current_period_end: null,
              organizations: {
                ein: '392204612',
                name: 'Startup Ventura',
                featured: true,
                claimed_by: null,
              },
            },
            {
              org_id: 'o1',
              tier: 'monthly',
              status: 'past_due',
              current_period_end: '2027-10-29T06:30:00Z',
              organizations: [
                { ein: '770000001', name: 'Food Share', featured: false, claimed_by: 'u1' },
              ],
            },
          ],
        };
      }
      if (call.table === 'profiles')
        return { data: [{ id: 'u1', email: 'director@foodshare.example.org' }] };
      return undefined;
    });
    mocks.createAdminClient.mockReturnValue(fake.client);

    const response = await getMembers(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="vcn-members-2026-10-28.csv"',
    );
    const [header, first, second] = lines(await response.text());
    expect(MEMBERS_HEADER).toEqual([
      'ein',
      'name',
      'tier',
      'status',
      'renewal_date',
      'featured',
      'claimed_by_email',
    ]);
    expect(header).toBe(MEMBERS_HEADER.map((column) => `"${column}"`).join(','));
    expect(first).toBe(
      '"77-0000001","Food Share","monthly","past_due","2027-10-28","no","director@foodshare.example.org"',
    );
    expect(second).toBe('"39-2204612","Startup Ventura","founding","comped","","yes",""');
  });
});

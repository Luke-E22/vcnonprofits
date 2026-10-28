/**
 * @vitest-environment node
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Profile } from '@/lib/supabase/types';

vi.mock('server-only', () => ({}));

const auth = vi.hoisted(() => ({
  client: null as unknown,
  profile: null as Profile | null,
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => auth.client }));
vi.mock('@/lib/auth/session', () => ({ getProfile: async () => auth.profile }));

import { getSignOnViewer } from './viewer';

const ORG_ID = '22222222-2222-4222-8222-222222222222';
const POSITION_ID = '9f5a934a-345c-4b62-845f-e6519f0a7b58';

interface Calls {
  tables: string[];
  selects: string[];
  filters: Array<[string, unknown]>;
}

interface OrganizationRow {
  id: string;
  name: string;
  verified: boolean;
  irs_status: string;
  admin_hidden: boolean;
}

/** A public, verified organization; tests override one field at a time. */
function organizationOf(overrides: Partial<OrganizationRow> = {}): OrganizationRow {
  return {
    id: ORG_ID,
    name: 'Food Share',
    verified: true,
    irs_status: 'active',
    admin_hidden: false,
    ...overrides,
  };
}

/** A Supabase client stand-in: one organizations row and a sign_ons count. */
function fakeClient(
  organization: OrganizationRow | null,
  signOnCount: number,
  calls: Calls,
  failCount = false,
) {
  return {
    from(table: string) {
      calls.tables.push(table);
      const query = {
        select(columns: string) {
          calls.selects.push(columns);
          return query;
        },
        eq(column: string, value: unknown) {
          calls.filters.push([column, value]);
          return query;
        },
        maybeSingle: async () => ({ data: organization, error: null }),
        then(resolve: (value: unknown) => void) {
          resolve(
            failCount
              ? { count: null, error: { message: 'boom' } }
              : { count: signOnCount, error: null },
          );
        },
      };
      return query;
    },
  };
}

function profileOf(overrides: Partial<Profile>): Profile {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'director@example.org',
    full_name: null,
    role: 'member',
    org_id: ORG_ID,
    created_at: '2026-10-27T00:00:00Z',
    updated_at: '2026-10-27T00:00:00Z',
    ...overrides,
  };
}

let calls: Calls;

beforeEach(() => {
  calls = { tables: [], selects: [], filters: [] };
  auth.client = fakeClient(organizationOf(), 0, calls);
  auth.profile = profileOf({});
});

describe('getSignOnViewer', () => {
  it('is preview when Supabase is not configured', async () => {
    auth.client = null;
    expect(await getSignOnViewer(POSITION_ID)).toEqual({ kind: 'preview' });
  });

  it('is a visitor when signed out', async () => {
    auth.profile = null;
    expect(await getSignOnViewer(POSITION_ID)).toEqual({ kind: 'visitor' });
  });

  it('is a visitor for a donor or a member without an organization', async () => {
    auth.profile = profileOf({ role: 'donor' });
    expect(await getSignOnViewer(POSITION_ID)).toEqual({ kind: 'visitor' });
    auth.profile = profileOf({ org_id: null });
    expect(await getSignOnViewer(POSITION_ID)).toEqual({ kind: 'visitor' });
  });

  it('is a visitor when the organization is not verified', async () => {
    auth.client = fakeClient(organizationOf({ verified: false }), 0, calls);
    expect(await getSignOnViewer(POSITION_ID)).toEqual({ kind: 'visitor' });
  });

  it('is a visitor when an admin hid or merged the verified organization', async () => {
    auth.client = fakeClient(organizationOf({ admin_hidden: true }), 0, calls);
    expect(await getSignOnViewer(POSITION_ID)).toEqual({ kind: 'visitor' });
    expect(calls.tables).toEqual(['organizations']);
  });

  it('is a visitor when the IRS no longer lists the verified organization as active', async () => {
    for (const irs_status of ['revoked', 'unknown']) {
      auth.client = fakeClient(organizationOf({ irs_status }), 1, calls);
      expect(await getSignOnViewer(POSITION_ID)).toEqual({ kind: 'visitor' });
    }
  });

  it('is a member who has not signed, reading the own organization and the sign-on', async () => {
    expect(await getSignOnViewer(POSITION_ID)).toEqual({
      kind: 'member',
      orgName: 'Food Share',
      signed: false,
    });
    expect(calls.tables).toEqual(['organizations', 'sign_ons']);
    expect(calls.selects[0]).toBe('id, name, verified, irs_status, admin_hidden');
    expect(calls.filters).toEqual([
      ['id', ORG_ID],
      ['position_id', POSITION_ID],
      ['org_id', ORG_ID],
    ]);
  });

  it('is a member who has signed, admins included', async () => {
    auth.profile = profileOf({ role: 'admin' });
    auth.client = fakeClient(organizationOf(), 1, calls);
    expect(await getSignOnViewer(POSITION_ID)).toEqual({
      kind: 'member',
      orgName: 'Food Share',
      signed: true,
    });
  });

  it('falls back to the claim prompt when a read fails', async () => {
    auth.client = fakeClient(organizationOf(), 0, calls, true);
    expect(await getSignOnViewer(POSITION_ID)).toEqual({ kind: 'visitor' });
    auth.client = {
      from() {
        throw new Error('network down');
      },
    };
    expect(await getSignOnViewer(POSITION_ID)).toEqual({ kind: 'visitor' });
  });
});

/**
 * @vitest-environment node
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SIGN_ON_IDLE } from '@/components/policy/types';
import type { PolicyPositionDetail } from '@/lib/data/types';
import type { Profile } from '@/lib/supabase/types';

vi.mock('server-only', () => ({}));

const state = vi.hoisted(() => ({
  client: null as unknown,
  profile: null as Profile | null,
  position: null as PolicyPositionDetail | null,
  revalidated: [] as string[],
  inserts: [] as unknown[],
  insertError: null as { code: string; message: string } | null,
  organization: null as {
    id: string;
    verified: boolean;
    irs_status: string;
    admin_hidden: boolean;
  } | null,
  organizationSelects: [] as string[],
}));

vi.mock('next/cache', () => ({
  revalidatePath: (path: string) => state.revalidated.push(path),
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => state.client }));
vi.mock('@/lib/auth/session', () => ({ getProfile: async () => state.profile }));
vi.mock('@/lib/data', () => ({
  data: {
    getPolicyPosition: async (slug: string, options?: { includeDrafts?: boolean }) => {
      // The action reads the public way: never with drafts.
      if (options?.includeDrafts) throw new Error('the action must not read drafts');
      return state.position && state.position.slug === slug ? state.position : null;
    },
  },
}));

import { signOnAction } from './actions';

const ORG_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '11111111-1111-4111-8111-111111111111';

const POSITION: PolicyPositionDetail = {
  id: '33333333-3333-4333-8333-333333333333',
  slug: 'fund-the-work',
  title: 'Fund the work',
  summary: null,
  position_md: 'Position.',
  evidence_md: 'Evidence.',
  ask_md: 'Ask.',
  status: 'published',
  deadline: null,
  created_at: '2026-10-01T16:00:00Z',
  updated_at: '2026-10-01T16:00:00Z',
  signOnCount: 0,
  signedOrganizations: [],
};

function fakeClient() {
  return {
    from(table: string) {
      if (table === 'organizations') {
        const query = {
          select(columns: string) {
            state.organizationSelects.push(columns);
            return query;
          },
          eq: () => query,
          maybeSingle: async () => ({ data: state.organization, error: null }),
        };
        return query;
      }
      if (table === 'sign_ons') {
        return {
          insert: async (row: unknown) => {
            state.inserts.push(row);
            return { error: state.insertError };
          },
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };
}

function form(slug: string | null): FormData {
  const formData = new FormData();
  if (slug !== null) formData.set('slug', slug);
  return formData;
}

beforeEach(() => {
  state.client = fakeClient();
  state.profile = {
    id: USER_ID,
    email: 'director@example.org',
    full_name: null,
    role: 'member',
    org_id: ORG_ID,
    created_at: '2026-10-27T00:00:00Z',
    updated_at: '2026-10-27T00:00:00Z',
  };
  state.position = POSITION;
  state.revalidated = [];
  state.inserts = [];
  state.insertError = null;
  state.organization = { id: ORG_ID, verified: true, irs_status: 'active', admin_hidden: false };
  state.organizationSelects = [];
});

describe('signOnAction', () => {
  it('inserts the sign-on for the member organization through the request client', async () => {
    const result = await signOnAction(SIGN_ON_IDLE, form('fund-the-work'));
    expect(result).toEqual({
      status: 'success',
      message: 'Your organization signed this position.',
    });
    expect(state.inserts).toEqual([
      { position_id: POSITION.id, org_id: ORG_ID, signed_by: USER_ID },
    ]);
    expect(state.revalidated).toEqual(['/about/policy/fund-the-work', '/about', '/']);
    expect(state.organizationSelects).toEqual(['id, verified, irs_status, admin_hidden']);
  });

  it('treats a second sign-on by the same organization as signed', async () => {
    state.insertError = { code: '23505', message: 'duplicate key value' };
    const result = await signOnAction(SIGN_ON_IDLE, form('fund-the-work'));
    expect(result.status).toBe('success');
  });

  it('reports a refused insert, such as a row level security denial, in text', async () => {
    state.insertError = { code: '42501', message: 'new row violates row-level security policy' };
    const result = await signOnAction(SIGN_ON_IDLE, form('fund-the-work'));
    expect(result).toEqual({
      status: 'error',
      message: 'We could not record your sign-on. Try again in a moment.',
    });
    expect(state.revalidated).toEqual([]);
  });

  it('refuses in preview mode, where there is no database', async () => {
    state.client = null;
    const result = await signOnAction(SIGN_ON_IDLE, form('fund-the-work'));
    expect(result).toEqual({
      status: 'error',
      message: 'Signing on is not available in preview mode.',
    });
  });

  it('refuses without a slug, for an unknown position and for a draft', async () => {
    expect((await signOnAction(SIGN_ON_IDLE, form(null))).status).toBe('error');
    expect(await signOnAction(SIGN_ON_IDLE, form('unknown'))).toEqual({
      status: 'error',
      message: 'This position is not open for sign-on.',
    });
    state.position = { ...POSITION, status: 'draft' };
    expect((await signOnAction(SIGN_ON_IDLE, form('fund-the-work'))).status).toBe('error');
    expect(state.inserts).toEqual([]);
  });

  it('refuses a signed-out reader, a donor and an unverified organization', async () => {
    state.profile = null;
    expect(await signOnAction(SIGN_ON_IDLE, form('fund-the-work'))).toEqual({
      status: 'error',
      message: 'Sign in to sign on for your organization.',
    });
    state.profile = {
      id: USER_ID,
      email: 'donor@example.org',
      full_name: null,
      role: 'donor',
      org_id: null,
      created_at: '2026-10-27T00:00:00Z',
      updated_at: '2026-10-27T00:00:00Z',
    };
    expect(await signOnAction(SIGN_ON_IDLE, form('fund-the-work'))).toEqual({
      status: 'error',
      message: 'Claim your profile to sign on.',
    });
    state.profile = { ...state.profile, role: 'member', org_id: ORG_ID };
    state.organization = { id: ORG_ID, verified: false, irs_status: 'active', admin_hidden: false };
    expect(await signOnAction(SIGN_ON_IDLE, form('fund-the-work'))).toEqual({
      status: 'error',
      message: 'Only verified organizations can sign. Claim your profile to sign on.',
    });
    expect(state.inserts).toEqual([]);
  });

  it('refuses a verified organization whose profile is not public, so no hidden signature counts', async () => {
    const message = "Your organization's profile is not public, so it cannot sign this position.";
    const verified = { id: ORG_ID, verified: true, irs_status: 'active', admin_hidden: false };
    for (const organization of [
      { ...verified, admin_hidden: true },
      { ...verified, irs_status: 'revoked' },
      { ...verified, irs_status: 'unknown' },
    ]) {
      state.organization = organization;
      expect(await signOnAction(SIGN_ON_IDLE, form('fund-the-work'))).toEqual({
        status: 'error',
        message,
      });
    }
    expect(state.inserts).toEqual([]);
    expect(state.revalidated).toEqual([]);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Profile } from '@/lib/supabase/types';

vi.mock('server-only', () => ({}));

const redirectMock = vi.hoisted(() =>
  vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
);
vi.mock('next/navigation', () => ({ redirect: redirectMock }));

const configuredMock = vi.hoisted(() => vi.fn(() => true));
vi.mock('@/lib/supabase/env', () => ({ isSupabaseConfigured: configuredMock }));

/**
 * React's cache() outside a server request calls straight through, so it is replaced with one that
 * remembers each wrapped function's result until the request scope is reset, as a server request
 * does. Every test starts a new request.
 */
const requestScope = vi.hoisted(() => {
  const resets: (() => void)[] = [];
  return {
    wrapped: 0,
    resets,
    newRequest() {
      for (const reset of resets) reset();
    },
  };
});
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    cache: <T>(fn: () => T): (() => T) => {
      requestScope.wrapped += 1;
      let memo: { value: T } | null = null;
      requestScope.resets.push(() => {
        memo = null;
      });
      return () => {
        if (!memo) memo = { value: fn() };
        return memo.value;
      };
    },
  };
});

type FakeClient = {
  auth: { getUser: () => Promise<{ data: { user: { id: string } | null }; error: unknown }> };
  from: (table: string) => {
    select: () => {
      eq: () => { maybeSingle: () => Promise<{ data: Profile | null; error: unknown }> };
    };
  };
};

const createClientMock = vi.hoisted(() => vi.fn<() => Promise<FakeClient | null>>());
vi.mock('@/lib/supabase/server', () => ({ createClient: createClientMock }));

import {
  getProfile,
  getUser,
  loginPath,
  requireAdmin,
  requireMember,
  requireUser,
  safeNextPath,
} from './session';

const USER = { id: '11111111-1111-4111-8111-111111111111' };

function profileOf(overrides: Partial<Profile>): Profile {
  return {
    id: USER.id,
    email: 'someone@example.org',
    full_name: null,
    role: 'donor',
    org_id: null,
    created_at: '2026-10-27T00:00:00Z',
    updated_at: '2026-10-27T00:00:00Z',
    ...overrides,
  };
}

function fakeClient(
  user: { id: string } | null,
  profile: Profile | null,
  counts: { auth: number; profile: number } = { auth: 0, profile: 0 },
): FakeClient {
  return {
    auth: {
      getUser: async () => {
        counts.auth += 1;
        return { data: { user }, error: null };
      },
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            counts.profile += 1;
            return { data: profile, error: null };
          },
        }),
      }),
    }),
  };
}

beforeEach(() => {
  requestScope.newRequest();
  configuredMock.mockReturnValue(true);
  createClientMock.mockReset();
  redirectMock.mockClear();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('safeNextPath and loginPath', () => {
  it('keeps same-site paths', () => {
    expect(safeNextPath('/dashboard')).toBe('/dashboard');
    expect(safeNextPath('/admin/claims?x=1')).toBe('/admin/claims?x=1');
  });

  it('falls back to / for anything that could leave the site', () => {
    expect(safeNextPath('https://example.com')).toBe('/');
    expect(safeNextPath('//example.com')).toBe('/');
    expect(safeNextPath('/\\example.com')).toBe('/');
    expect(safeNextPath('')).toBe('/');
    expect(safeNextPath(undefined)).toBe('/');
  });

  it('encodes the next path into the login url', () => {
    expect(loginPath('/dashboard?tab=news')).toBe('/login?next=%2Fdashboard%3Ftab%3Dnews');
  });
});

describe('when Supabase is not configured', () => {
  beforeEach(() => {
    configuredMock.mockReturnValue(false);
    createClientMock.mockResolvedValue(null);
  });

  it('every helper returns null without redirecting', async () => {
    expect(await getUser()).toBeNull();
    expect(await getProfile()).toBeNull();
    expect(await requireUser('/dashboard')).toBeNull();
    expect(await requireMember('/dashboard')).toBeNull();
    expect(await requireAdmin('/admin')).toBeNull();
    expect(redirectMock).not.toHaveBeenCalled();
  });
});

describe('getUser and getProfile', () => {
  it('return null when signed out', async () => {
    createClientMock.mockResolvedValue(fakeClient(null, null));
    expect(await getUser()).toBeNull();
    expect(await getProfile()).toBeNull();
  });

  it('return the user and the profile row when signed in', async () => {
    const profile = profileOf({ role: 'member', org_id: 'org-1' });
    createClientMock.mockResolvedValue(fakeClient(USER, profile));
    expect(await getUser()).toEqual(USER);
    expect(await getProfile()).toEqual(profile);
  });
});

describe('one session check per request', () => {
  it('wraps getUser and getProfile in React cache', () => {
    expect(requestScope.wrapped).toBe(2);
  });

  it('verifies the session and reads the profile once however many helpers ask', async () => {
    const counts = { auth: 0, profile: 0 };
    const profile = profileOf({ role: 'admin' });
    createClientMock.mockResolvedValue(fakeClient(USER, profile, counts));
    expect(await getUser()).toEqual(USER);
    expect(await getProfile()).toEqual(profile);
    expect(await getUser()).toEqual(USER);
    expect(await requireUser('/dashboard')).toEqual(USER);
    expect(await requireMember('/dashboard')).toEqual(profile);
    expect(await requireAdmin('/admin')).toEqual(profile);
    expect(counts).toEqual({ auth: 1, profile: 1 });

    // The next request asks the Auth server again.
    requestScope.newRequest();
    expect(await getProfile()).toEqual(profile);
    expect(counts).toEqual({ auth: 2, profile: 2 });
  });

  it('reads no profile when the request is signed out', async () => {
    const counts = { auth: 0, profile: 0 };
    createClientMock.mockResolvedValue(fakeClient(null, null, counts));
    expect(await getProfile()).toBeNull();
    expect(await getUser()).toBeNull();
    expect(counts).toEqual({ auth: 1, profile: 0 });
  });
});

describe('requireUser', () => {
  it('redirects to /login with the next path when signed out', async () => {
    createClientMock.mockResolvedValue(fakeClient(null, null));
    await expect(requireUser('/dashboard')).rejects.toThrow(
      'NEXT_REDIRECT:/login?next=%2Fdashboard',
    );
  });

  it('returns the user when signed in', async () => {
    createClientMock.mockResolvedValue(fakeClient(USER, profileOf({})));
    expect(await requireUser('/dashboard')).toEqual(USER);
    expect(redirectMock).not.toHaveBeenCalled();
  });
});

describe('requireMember', () => {
  it('redirects to /login when signed out', async () => {
    createClientMock.mockResolvedValue(fakeClient(null, null));
    await expect(requireMember('/dashboard')).rejects.toThrow(
      'NEXT_REDIRECT:/login?next=%2Fdashboard',
    );
  });

  it('redirects to / for a donor', async () => {
    createClientMock.mockResolvedValue(fakeClient(USER, profileOf({ role: 'donor' })));
    await expect(requireMember('/dashboard')).rejects.toThrow('NEXT_REDIRECT:/');
  });

  it('redirects to / for a member with no organization attached', async () => {
    createClientMock.mockResolvedValue(
      fakeClient(USER, profileOf({ role: 'member', org_id: null })),
    );
    await expect(requireMember('/dashboard')).rejects.toThrow('NEXT_REDIRECT:/');
  });

  it('returns the profile for a member with an organization', async () => {
    const profile = profileOf({ role: 'member', org_id: 'org-1' });
    createClientMock.mockResolvedValue(fakeClient(USER, profile));
    expect(await requireMember('/dashboard')).toEqual(profile);
  });

  it('lets an admin through', async () => {
    const profile = profileOf({ role: 'admin' });
    createClientMock.mockResolvedValue(fakeClient(USER, profile));
    expect(await requireMember('/dashboard')).toEqual(profile);
  });
});

describe('requireAdmin', () => {
  it('redirects to /login when signed out', async () => {
    createClientMock.mockResolvedValue(fakeClient(null, null));
    await expect(requireAdmin('/admin')).rejects.toThrow('NEXT_REDIRECT:/login?next=%2Fadmin');
  });

  it('redirects to / for a member', async () => {
    createClientMock.mockResolvedValue(
      fakeClient(USER, profileOf({ role: 'member', org_id: 'org-1' })),
    );
    await expect(requireAdmin('/admin')).rejects.toThrow('NEXT_REDIRECT:/');
  });

  it('returns the profile for an admin', async () => {
    const profile = profileOf({ role: 'admin' });
    createClientMock.mockResolvedValue(fakeClient(USER, profile));
    expect(await requireAdmin('/admin')).toEqual(profile);
  });
});

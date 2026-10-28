// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

type AuthResult = { data: unknown; error: { message: string } | null };

const exchangeCodeForSession = vi.hoisted(() =>
  vi.fn<(code: string, options?: { flowId?: string }) => Promise<AuthResult>>(async () => ({
    data: {},
    error: null,
  })),
);
const verifyOtp = vi.hoisted(() =>
  vi.fn<(params: { type: string; token_hash: string }) => Promise<AuthResult>>(async () => ({
    data: {},
    error: null,
  })),
);
const signOut = vi.hoisted(() => vi.fn(async () => ({ error: null })));
/** Who the link signed in, and their profile, for the role-based landing page. */
const signedIn = vi.hoisted(() => ({
  user: { id: 'user-1' } as { id: string } | null,
  profile: null as { role: string; org_id: string | null } | null,
}));
const getUser = vi.hoisted(() =>
  vi.fn(async () => ({ data: { user: signedIn.user }, error: null })),
);
function fakeClient() {
  return {
    auth: { exchangeCodeForSession, verifyOtp, signOut, getUser },
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: signedIn.profile, error: null }) }),
      }),
    }),
  };
}
const createClientMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/server', () => ({ createClient: createClientMock }));

import { GET as callback } from './callback/route';
import { GET as confirm } from './confirm/route';
import { homeAfterSignIn, isSafeNextPath, loginHref, nextPathOrNull } from './next-path';
import { POST as signout } from './signout/route';

const ORIGIN = 'http://localhost:3300';

function location(response: Response): string | null {
  return response.headers.get('location');
}

beforeEach(() => {
  exchangeCodeForSession.mockClear();
  verifyOtp.mockClear();
  signOut.mockClear();
  getUser.mockClear();
  signedIn.user = { id: 'user-1' };
  signedIn.profile = { role: 'member', org_id: 'org-1' };
  createClientMock.mockReset();
  createClientMock.mockResolvedValue(fakeClient());
});

describe('GET /auth/callback', () => {
  it('exchanges the code, then redirects to the validated next', async () => {
    const response = await callback(
      new Request(`${ORIGIN}/auth/callback?code=abc123&next=%2Fclaim%2Fventura-food-share`),
    );
    expect(exchangeCodeForSession).toHaveBeenCalledWith('abc123', undefined);
    expect(response.status).toBe(307);
    expect(location(response)).toBe(`${ORIGIN}/claim/ventura-food-share`);
  });

  it('without a next, lands where their role belongs, and never off the site', async () => {
    const plain = await callback(new Request(`${ORIGIN}/auth/callback?code=abc123`));
    expect(location(plain)).toBe(`${ORIGIN}/dashboard`);
    const evil = await callback(
      new Request(`${ORIGIN}/auth/callback?code=abc123&next=%2F%2Fevil.example%2Fx`),
    );
    expect(location(evil)).toBe(`${ORIGIN}/dashboard`);

    // A donor would be sent home by the dashboard, so they land on the claim search.
    signedIn.profile = { role: 'donor', org_id: null };
    const donor = await callback(new Request(`${ORIGIN}/auth/callback?code=abc123`));
    expect(location(donor)).toBe(`${ORIGIN}/claim`);

    signedIn.profile = { role: 'admin', org_id: null };
    const admin = await callback(new Request(`${ORIGIN}/auth/callback?code=abc123`));
    expect(location(admin)).toBe(`${ORIGIN}/admin`);
  });

  it('does not read the profile when a page asked for the person', async () => {
    await callback(new Request(`${ORIGIN}/auth/callback?code=abc123&next=%2Fclaim%2Fx`));
    expect(getUser).not.toHaveBeenCalled();
  });

  it('passes the PKCE flow id through when Supabase adds one', async () => {
    await callback(new Request(`${ORIGIN}/auth/callback?code=abc123&sb_flow_id=flow-1`));
    expect(exchangeCodeForSession).toHaveBeenCalledWith('abc123', { flowId: 'flow-1' });
  });

  it('sends a bad or missing code back to /login?error=link', async () => {
    exchangeCodeForSession.mockResolvedValueOnce({
      data: null,
      error: { message: 'invalid flow state' },
    });
    const bad = await callback(
      new Request(`${ORIGIN}/auth/callback?code=expired&next=%2Fclaim%2Fventura-food-share`),
    );
    expect(location(bad)).toBe(`${ORIGIN}/login?error=link&next=%2Fclaim%2Fventura-food-share`);

    const missing = await callback(
      new Request(`${ORIGIN}/auth/callback?error=access_denied&error_code=otp_expired`),
    );
    expect(location(missing)).toBe(`${ORIGIN}/login?error=link`);
    expect(exchangeCodeForSession).toHaveBeenCalledTimes(1);

    createClientMock.mockResolvedValueOnce(null);
    const notConfigured = await callback(new Request(`${ORIGIN}/auth/callback?code=abc123`));
    expect(location(notConfigured)).toBe(`${ORIGIN}/login?error=link`);
  });
});

describe('GET /auth/confirm', () => {
  it('verifies the token hash, then redirects to next', async () => {
    const response = await confirm(
      new Request(`${ORIGIN}/auth/confirm?token_hash=hash1&type=email&next=%2Fclaim`),
    );
    expect(verifyOtp).toHaveBeenCalledWith({ type: 'email', token_hash: 'hash1' });
    expect(location(response)).toBe(`${ORIGIN}/claim`);
  });

  it('without a next, lands where their role belongs', async () => {
    signedIn.profile = { role: 'donor', org_id: null };
    const response = await confirm(
      new Request(`${ORIGIN}/auth/confirm?token_hash=hash1&type=email`),
    );
    expect(location(response)).toBe(`${ORIGIN}/claim`);
  });

  it('refuses an unknown type, a missing hash and a failed verification', async () => {
    const recovery = await confirm(
      new Request(`${ORIGIN}/auth/confirm?token_hash=hash1&type=recovery`),
    );
    expect(location(recovery)).toBe(`${ORIGIN}/login?error=link`);
    const noHash = await confirm(new Request(`${ORIGIN}/auth/confirm?type=email`));
    expect(location(noHash)).toBe(`${ORIGIN}/login?error=link`);
    expect(verifyOtp).not.toHaveBeenCalled();

    verifyOtp.mockResolvedValueOnce({ data: null, error: { message: 'expired' } });
    const failed = await confirm(
      new Request(`${ORIGIN}/auth/confirm?token_hash=hash1&type=magiclink`),
    );
    expect(location(failed)).toBe(`${ORIGIN}/login?error=link`);
  });
});

describe('POST /auth/signout', () => {
  it('signs out and goes home with a 303', async () => {
    const response = await signout(new Request(`${ORIGIN}/auth/signout`, { method: 'POST' }));
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(303);
    expect(location(response)).toBe(`${ORIGIN}/`);
  });

  it('still goes home when Supabase is not configured', async () => {
    createClientMock.mockResolvedValueOnce(null);
    const response = await signout(new Request(`${ORIGIN}/auth/signout`, { method: 'POST' }));
    expect(location(response)).toBe(`${ORIGIN}/`);
  });

  it('accepts a form posted from the site itself', async () => {
    const sameSite: Array<Record<string, string>> = [
      { origin: ORIGIN, 'sec-fetch-site': 'same-origin' },
      { origin: ORIGIN },
      // An older browser that sends Sec-Fetch-Site but no Origin.
      { 'sec-fetch-site': 'same-origin' },
    ];
    for (const headers of sameSite) {
      const response = await signout(
        new Request(`${ORIGIN}/auth/signout`, { method: 'POST', headers }),
      );
      expect(response.status, JSON.stringify(headers)).toBe(303);
    }
    expect(signOut).toHaveBeenCalledTimes(sameSite.length);
  });

  it('refuses a post from another site and signs nobody out', async () => {
    const crossSite: Array<Record<string, string>> = [
      { origin: 'https://evil.example' },
      { origin: 'null' },
      { origin: 'not an origin' },
      { 'sec-fetch-site': 'cross-site' },
      // A sibling subdomain is the same site, not this site.
      { origin: 'http://other.localhost:3300' },
      { 'sec-fetch-site': 'same-site' },
      // The browser's own Sec-Fetch-Site wins over an Origin that names this host.
      { origin: ORIGIN, 'sec-fetch-site': 'cross-site' },
    ];
    for (const headers of crossSite) {
      const response = await signout(
        new Request(`${ORIGIN}/auth/signout`, { method: 'POST', headers }),
      );
      expect(response.status, JSON.stringify(headers)).toBe(403);
      expect(location(response)).toBeNull();
      expect(await response.text()).toBe('Sign out from Ventura County Nonprofits itself.');
    }
    expect(signOut).not.toHaveBeenCalled();
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it('compares the origin with the forwarded host behind a proxy', async () => {
    const response = await signout(
      new Request('http://internal:3000/auth/signout', {
        method: 'POST',
        headers: { origin: 'https://vcnonprofits.com', 'x-forwarded-host': 'vcnonprofits.com' },
      }),
    );
    expect(response.status).toBe(303);
  });
});

describe('next-path', () => {
  it('accepts same-site paths only', () => {
    expect(isSafeNextPath('/claim/x?step=2#top')).toBe(true);
    expect(isSafeNextPath('/')).toBe(true);
    for (const bad of [
      '',
      'claim',
      '//evil.example',
      '/\\evil.example',
      '/\tevil',
      'https://evil.example',
      `/${'a'.repeat(600)}`,
      null,
      42,
    ]) {
      expect(isSafeNextPath(bad), String(bad)).toBe(false);
    }
    expect(nextPathOrNull('//evil.example')).toBeNull();
    expect(nextPathOrNull('/claim/x')).toBe('/claim/x');
  });

  it('builds the login link with the destination kept', () => {
    expect(loginHref('/claim/x')).toBe('/login?next=%2Fclaim%2Fx');
    expect(loginHref('/dashboard')).toBe('/login?next=%2Fdashboard');
    expect(loginHref(null)).toBe('/login');
    expect(loginHref('/claim/x', 'link')).toBe('/login?error=link&next=%2Fclaim%2Fx');
    expect(loginHref('//evil.example')).toBe('/login');
  });

  it('sends only someone who manages an organization to the dashboard', () => {
    expect(homeAfterSignIn({ role: 'member', org_id: 'org-1' })).toBe('/dashboard');
    expect(homeAfterSignIn({ role: 'admin', org_id: 'org-1' })).toBe('/dashboard');
    expect(homeAfterSignIn({ role: 'admin', org_id: null })).toBe('/admin');
    expect(homeAfterSignIn({ role: 'donor', org_id: null })).toBe('/claim');
    expect(homeAfterSignIn({ role: 'member', org_id: null })).toBe('/claim');
    expect(homeAfterSignIn(null)).toBe('/claim');
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const getClaimsMock = vi.hoisted(() => vi.fn(async () => ({ data: null, error: null })));
const createServerClientMock = vi.hoisted(() =>
  vi.fn(() => ({ auth: { getClaims: getClaimsMock } })),
);
vi.mock('@supabase/ssr', () => ({ createServerClient: createServerClientMock }));

import { config, proxy } from './proxy';

const ORIGINAL_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ORIGINAL_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

beforeEach(() => {
  getClaimsMock.mockClear();
  createServerClientMock.mockClear();
});

afterEach(() => {
  if (ORIGINAL_URL === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  else process.env.NEXT_PUBLIC_SUPABASE_URL = ORIGINAL_URL;
  if (ORIGINAL_KEY === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = ORIGINAL_KEY;
});

describe('proxy', () => {
  it('passes the request through untouched when Supabase is not configured', async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const response = await proxy(new NextRequest('http://localhost:3300/directory'));
    expect(response.status).toBe(200);
    expect(createServerClientMock).not.toHaveBeenCalled();
    expect(getClaimsMock).not.toHaveBeenCalled();
  });

  it('refreshes the session when Supabase is configured', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon';
    const response = await proxy(new NextRequest('http://localhost:3300/dashboard'));
    expect(response.status).toBe(200);
    expect(createServerClientMock).toHaveBeenCalledWith(
      'https://example.supabase.co',
      'anon',
      expect.objectContaining({ cookies: expect.any(Object) }),
    );
    expect(getClaimsMock).toHaveBeenCalledTimes(1);
  });
});

describe('proxy matcher', () => {
  // The matcher is a path-to-regexp source with one negative lookahead; anchoring it as a plain
  // RegExp is close enough to Next.js to check which paths it covers.
  const pattern = new RegExp(`^${config.matcher[0]}$`);

  it('covers pages', () => {
    for (const path of ['/', '/directory', '/match/results/abc', '/dashboard', '/admin/claims']) {
      expect(pattern.test(path), path).toBe(true);
    }
  });

  it('skips Next internals, static assets, webhooks and cron', () => {
    for (const path of [
      '/_next/static/chunks/app.js',
      '/_next/image?url=x',
      '/favicon.ico',
      '/fonts/Newsreader-Variable.woff2',
      '/logos/vcn-mark.svg',
      '/api/webhooks/stripe',
      '/api/cron/rss',
      '/robots.txt',
      '/sitemap.xml',
    ]) {
      expect(pattern.test(path), path).toBe(false);
    }
  });

  it('covers the match API route', () => {
    expect(pattern.test('/api/match')).toBe(true);
  });
});

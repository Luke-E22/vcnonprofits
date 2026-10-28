import { describe, expect, it } from 'vitest';

import { LOCAL_SITE_URL, resolveSiteUrl, site, SITE_URL_REFUSED_MESSAGE } from './site';

describe('resolveSiteUrl', () => {
  it('refuses a production deployment without a public https origin', () => {
    for (const value of [
      undefined,
      '',
      '   ',
      // The value .env.example ships with, copied into the Vercel project by mistake.
      'http://localhost:3300',
      'https://localhost',
      'https://127.0.0.1:3300',
      'https://app.localhost',
      'http://vcnonprofits.com',
      'vcnonprofits.com',
    ]) {
      expect(
        () => resolveSiteUrl({ NEXT_PUBLIC_SITE_URL: value, VERCEL_ENV: 'production' }),
        String(value),
      ).toThrow(SITE_URL_REFUSED_MESSAGE);
    }
  });

  it('uses the configured origin in production, without a trailing slash', () => {
    expect(
      resolveSiteUrl({
        NEXT_PUBLIC_SITE_URL: 'https://vcnonprofits.com',
        VERCEL_ENV: 'production',
      }),
    ).toBe('https://vcnonprofits.com');
    expect(
      resolveSiteUrl({
        NEXT_PUBLIC_SITE_URL: ' https://vcnonprofits.com/ ',
        VERCEL_ENV: 'production',
      }),
    ).toBe('https://vcnonprofits.com');
  });

  it('falls back to localhost on a laptop, in tests and on preview deployments', () => {
    expect(resolveSiteUrl({})).toBe(LOCAL_SITE_URL);
    expect(resolveSiteUrl({ VERCEL_ENV: 'preview' })).toBe('http://localhost:3300');
    expect(resolveSiteUrl({ VERCEL_ENV: 'development', NEXT_PUBLIC_SITE_URL: '' })).toBe(
      LOCAL_SITE_URL,
    );
    expect(
      resolveSiteUrl({
        VERCEL_ENV: 'preview',
        NEXT_PUBLIC_SITE_URL: 'https://preview.example.org/',
      }),
    ).toBe('https://preview.example.org');
  });

  it('gives the site config an origin in this environment', () => {
    expect(site.url).toMatch(/^https?:\/\/[^/]+$/);
  });
});

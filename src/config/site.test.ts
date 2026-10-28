import { afterEach, describe, expect, it, vi } from 'vitest';

import { LOCAL_SITE_URL, resolveSiteUrl, site, SITE_URL_REFUSED_MESSAGE } from './site';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('resolveSiteUrl', () => {
  it('refuses a production deploy without a public https origin', () => {
    for (const value of [
      undefined,
      '',
      '   ',
      // The value .env.example ships with, copied into the Netlify site settings by mistake.
      'http://localhost:3300',
      'https://localhost',
      'https://127.0.0.1:3300',
      'https://app.localhost',
      'https://[::1]:3300',
      'http://vcnonprofits.org',
      'vcnonprofits.org',
    ]) {
      expect(
        () => resolveSiteUrl({ NEXT_PUBLIC_SITE_URL: value, VCN_DEPLOY_CONTEXT: 'production' }),
        String(value),
      ).toThrow(SITE_URL_REFUSED_MESSAGE);
    }
  });

  it('uses the configured origin in production, without a trailing slash', () => {
    expect(
      resolveSiteUrl({
        NEXT_PUBLIC_SITE_URL: 'https://vcnonprofits.org',
        VCN_DEPLOY_CONTEXT: 'production',
      }),
    ).toBe('https://vcnonprofits.org');
    expect(
      resolveSiteUrl({
        NEXT_PUBLIC_SITE_URL: ' https://vcnonprofits.org/ ',
        VCN_DEPLOY_CONTEXT: 'production',
      }),
    ).toBe('https://vcnonprofits.org');
  });

  it("accepts Netlify's own address, which a production build inlines when none is set", () => {
    expect(
      resolveSiteUrl({
        NEXT_PUBLIC_SITE_URL: 'https://vcnonprofits.netlify.app',
        VCN_DEPLOY_CONTEXT: 'production',
      }),
    ).toBe('https://vcnonprofits.netlify.app');
  });

  it('falls back to localhost on a laptop, in tests and on previews without an address', () => {
    expect(resolveSiteUrl({})).toBe(LOCAL_SITE_URL);
    expect(resolveSiteUrl({ VCN_DEPLOY_CONTEXT: 'preview' })).toBe('http://localhost:3300');
    expect(resolveSiteUrl({ VCN_DEPLOY_CONTEXT: 'development', NEXT_PUBLIC_SITE_URL: '' })).toBe(
      LOCAL_SITE_URL,
    );
  });

  it("uses a preview's own address, as DEPLOY_PRIME_URL inlines it", () => {
    expect(
      resolveSiteUrl({
        VCN_DEPLOY_CONTEXT: 'preview',
        NEXT_PUBLIC_SITE_URL: 'https://deploy-preview-12--vcnonprofits.netlify.app/',
      }),
    ).toBe('https://deploy-preview-12--vcnonprofits.netlify.app');
    expect(
      resolveSiteUrl({
        VCN_DEPLOY_CONTEXT: 'preview',
        NEXT_PUBLIC_SITE_URL: 'http://localhost:3300',
      }),
    ).toBe('http://localhost:3300');
  });

  it('judges production by VCN_DEPLOY_CONTEXT alone', () => {
    vi.stubEnv('CONTEXT', 'production');
    expect(resolveSiteUrl({ NEXT_PUBLIC_SITE_URL: 'http://localhost:3300' })).toBe(
      'http://localhost:3300',
    );
    expect(() => resolveSiteUrl({ VCN_DEPLOY_CONTEXT: 'production' })).toThrow(
      SITE_URL_REFUSED_MESSAGE,
    );
  });

  it('names no hosting platform but Netlify in the refusal', () => {
    expect(SITE_URL_REFUSED_MESSAGE).toMatch(/NEXT_PUBLIC_SITE_URL/);
    expect(SITE_URL_REFUSED_MESSAGE).toMatch(/Netlify's URL/);
    expect(SITE_URL_REFUSED_MESSAGE).not.toMatch(/vercel/i);
  });

  it('gives the site config an origin in this environment', () => {
    expect(site.url).toMatch(/^https?:\/\/[^/]+$/);
  });
});

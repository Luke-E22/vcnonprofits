import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  deployContext,
  deployContextFrom,
  isProductionDeploy,
  siteUrlForBuild,
  type DeployContext,
} from './deploy';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('deployContextFrom', () => {
  it.each<[string | undefined, DeployContext]>([
    ['production', 'production'],
    ['deploy-preview', 'preview'],
    ['branch-deploy', 'preview'],
    ['dev', 'development'],
    [undefined, 'development'],
  ])('maps Netlify CONTEXT %s to %s', (name, context) => {
    expect(deployContextFrom(name)).toBe(context);
  });

  it('reads its own names back, so an inlined value maps to itself', () => {
    for (const context of ['production', 'preview', 'development'] as const) {
      expect(deployContextFrom(context)).toBe(context);
    }
  });

  it('treats blank as development, whatever the case or spacing', () => {
    expect(deployContextFrom('')).toBe('development');
    expect(deployContextFrom('   ')).toBe('development');
    expect(deployContextFrom(null)).toBe('development');
    expect(deployContextFrom(' Production ')).toBe('production');
    expect(deployContextFrom('DEPLOY-PREVIEW')).toBe('preview');
  });

  it('treats a name it does not know as a preview, never as the live site', () => {
    expect(deployContextFrom('staging')).toBe('preview');
    expect(deployContextFrom('prod')).toBe('preview');
  });
});

describe('deployContext and isProductionDeploy', () => {
  it('read VCN_DEPLOY_CONTEXT from the env they are given', () => {
    expect(deployContext({ VCN_DEPLOY_CONTEXT: 'production' })).toBe('production');
    expect(deployContext({ VCN_DEPLOY_CONTEXT: 'preview' })).toBe('preview');
    expect(deployContext({ VCN_DEPLOY_CONTEXT: 'development' })).toBe('development');
    expect(deployContext({})).toBe('development');
    expect(isProductionDeploy({ VCN_DEPLOY_CONTEXT: 'production' })).toBe(true);
    expect(isProductionDeploy({ VCN_DEPLOY_CONTEXT: 'preview' })).toBe(false);
    expect(isProductionDeploy({ VCN_DEPLOY_CONTEXT: 'development' })).toBe(false);
    expect(isProductionDeploy({})).toBe(false);
  });

  it('accept process.env itself', () => {
    expect(deployContext(process.env)).toBe(deployContext());
  });

  it('read the process when called with no argument, and default to development', () => {
    vi.stubEnv('VCN_DEPLOY_CONTEXT', '');
    expect(deployContext()).toBe('development');
    expect(isProductionDeploy()).toBe(false);
    vi.stubEnv('VCN_DEPLOY_CONTEXT', 'preview');
    expect(deployContext()).toBe('preview');
    vi.stubEnv('VCN_DEPLOY_CONTEXT', 'production');
    expect(deployContext()).toBe('production');
    expect(isProductionDeploy()).toBe(true);
  });

  it("never read Netlify's CONTEXT or the old Vercel variable at runtime", () => {
    vi.stubEnv('VCN_DEPLOY_CONTEXT', '');
    vi.stubEnv('CONTEXT', 'production');
    // Built from parts so a search of the repository for the old variable finds no reader.
    vi.stubEnv(['VERCEL', 'ENV'].join('_'), 'production');
    expect(deployContext()).toBe('development');
    expect(isProductionDeploy()).toBe(false);
  });
});

describe('siteUrlForBuild', () => {
  const netlify = {
    URL: 'https://vcnonprofits.org',
    DEPLOY_PRIME_URL: 'https://deploy-preview-12--vcnonprofits.netlify.app',
  };

  it('uses the configured address in every context', () => {
    for (const CONTEXT of ['production', 'deploy-preview', 'branch-deploy', 'dev', undefined]) {
      expect(
        siteUrlForBuild({ ...netlify, CONTEXT, NEXT_PUBLIC_SITE_URL: ' https://example.org ' }),
        String(CONTEXT),
      ).toBe('https://example.org');
    }
  });

  it("uses Netlify's URL on a production build without one", () => {
    expect(siteUrlForBuild({ ...netlify, CONTEXT: 'production' })).toBe('https://vcnonprofits.org');
    expect(siteUrlForBuild({ ...netlify, CONTEXT: 'production', NEXT_PUBLIC_SITE_URL: '  ' })).toBe(
      'https://vcnonprofits.org',
    );
  });

  it("uses this deploy's DEPLOY_PRIME_URL on a deploy preview or branch deploy", () => {
    expect(siteUrlForBuild({ ...netlify, CONTEXT: 'deploy-preview' })).toBe(
      'https://deploy-preview-12--vcnonprofits.netlify.app',
    );
    expect(
      siteUrlForBuild({
        CONTEXT: 'branch-deploy',
        DEPLOY_PRIME_URL: 'https://staging--vcnonprofits.netlify.app',
      }),
    ).toBe('https://staging--vcnonprofits.netlify.app');
  });

  it('leaves the address unset on a laptop, where the site falls back to localhost', () => {
    expect(siteUrlForBuild({ ...netlify, CONTEXT: 'dev' })).toBeUndefined();
    expect(siteUrlForBuild({})).toBeUndefined();
    expect(siteUrlForBuild({ CONTEXT: 'production' })).toBeUndefined();
    expect(siteUrlForBuild({ CONTEXT: 'deploy-preview', DEPLOY_PRIME_URL: ' ' })).toBeUndefined();
  });
});

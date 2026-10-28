import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));

const configuredMock = vi.hoisted(() => vi.fn(() => false));
vi.mock('@/lib/supabase/env', () => ({ isSupabaseConfigured: configuredMock }));

import {
  createDataSource,
  data,
  isPreviewMode,
  isPreviewModeAllowed,
  PREVIEW_MODE_MESSAGE,
  PREVIEW_MODE_REFUSED_MESSAGE,
} from './index';
import { FixtureDataSource } from './fixtures';
import { SupabaseDataSource } from './supabase';
import type { DataSource } from './types';

const METHODS: (keyof DataSource)[] = [
  'searchOrganizations',
  'getOrganizationBySlug',
  'getOrganizationByEin',
  'findOrganizationsByNameOrEin',
  'getOrganizationsByIds',
  'getMatchCandidates',
  'saveQuizResult',
  'getQuizResult',
  'setQuizResultEmail',
  'listNews',
  'getNewsBySlug',
  'listLatestNews',
  'listNewsForOrganization',
  'listPolicyPositions',
  'getPolicyPosition',
  'getSignOnCount',
  'getPublicSettings',
  'getStats',
  'listSitemapRecords',
];

describe('the data source choice', () => {
  it('is the fixture backend when Supabase is not configured', () => {
    expect(data).toBeInstanceOf(FixtureDataSource);
    expect(isPreviewMode()).toBe(true);
    expect(createDataSource(false)).toBeInstanceOf(FixtureDataSource);
  });

  it('is the Supabase backend when it is configured', () => {
    expect(createDataSource(true)).toBeInstanceOf(SupabaseDataSource);
    configuredMock.mockReturnValueOnce(true);
    expect(isPreviewMode()).toBe(false);
  });

  it('refuses preview mode on the production site and allows it everywhere else', () => {
    expect(isPreviewModeAllowed({ VCN_DEPLOY_CONTEXT: 'production' })).toBe(false);
    expect(isPreviewModeAllowed({ VCN_DEPLOY_CONTEXT: 'preview' })).toBe(true);
    expect(isPreviewModeAllowed({ VCN_DEPLOY_CONTEXT: 'development' })).toBe(true);
    expect(isPreviewModeAllowed({})).toBe(true);
    expect(() => createDataSource(false, { VCN_DEPLOY_CONTEXT: 'production' })).toThrow(
      PREVIEW_MODE_REFUSED_MESSAGE,
    );
    expect(createDataSource(false, { VCN_DEPLOY_CONTEXT: 'preview' })).toBeInstanceOf(
      FixtureDataSource,
    );
    expect(createDataSource(true, { VCN_DEPLOY_CONTEXT: 'production' })).toBeInstanceOf(
      SupabaseDataSource,
    );
  });

  it('reads the inlined deploy context when no env is passed', () => {
    vi.stubEnv('VCN_DEPLOY_CONTEXT', 'production');
    try {
      expect(isPreviewModeAllowed()).toBe(false);
      expect(() => createDataSource(false)).toThrow(PREVIEW_MODE_REFUSED_MESSAGE);
      expect(createDataSource(true)).toBeInstanceOf(SupabaseDataSource);
      vi.stubEnv('VCN_DEPLOY_CONTEXT', 'preview');
      expect(isPreviewModeAllowed()).toBe(true);
      expect(createDataSource(false)).toBeInstanceOf(FixtureDataSource);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("ignores Netlify's CONTEXT at runtime, which next.config.ts has already mapped", () => {
    vi.stubEnv('VCN_DEPLOY_CONTEXT', '');
    vi.stubEnv('CONTEXT', 'production');
    try {
      expect(isPreviewModeAllowed()).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('names the preview mode messages the pages and logs share', () => {
    expect(PREVIEW_MODE_MESSAGE).toMatch(/^Preview mode: reading data\/fixtures/);
    expect(PREVIEW_MODE_MESSAGE).toMatch(/not live data/);
    expect(PREVIEW_MODE_REFUSED_MESSAGE).toMatch(/production/);
    expect(PREVIEW_MODE_REFUSED_MESSAGE).toMatch(/NEXT_PUBLIC_SUPABASE_URL/);
    expect(PREVIEW_MODE_REFUSED_MESSAGE).not.toMatch(/vercel/i);
  });

  it('both backends implement every DataSource method', () => {
    for (const backend of [new FixtureDataSource(), new SupabaseDataSource()]) {
      for (const method of METHODS) {
        expect(typeof backend[method], method).toBe('function');
      }
    }
  });
});

// Built from its code point so this file never holds the character itself.
const EM_DASH = String.fromCharCode(0x2014);

describe('voice rules in src/lib/data', () => {
  it('contain no em dash anywhere', async () => {
    const dir = path.join(process.cwd(), 'src', 'lib', 'data');
    for (const name of await readdir(dir)) {
      const text = await readFile(path.join(dir, name), 'utf8');
      expect(text, name).not.toContain(EM_DASH);
    }
  });
});

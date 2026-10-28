/**
 * @vitest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OG_IMAGE_CACHE_CONTROL, OG_IMAGE_SIZE } from '@/components/home/og';
import type { Organization } from '@/lib/supabase/types';

const holder = vi.hoisted(() => ({
  organization: null as { slug: string; name: string } | null,
  reads: [] as string[],
  calls: [] as Array<{ title: string; headers?: Record<string, string> }>,
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/data', () => ({
  data: {
    getOrganizationBySlug: async (slug: string) => {
      holder.reads.push(slug);
      return holder.organization && holder.organization.slug === slug
        ? (holder.organization as unknown as Organization)
        : null;
    },
  },
  isPreviewMode: () => true,
}));
vi.mock('@/components/home/og', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/home/og')>();
  return {
    ...actual,
    renderOgImage: async (options: { title: string; headers?: Record<string, string> }) => {
      holder.calls.push(options);
      return new Response('png', {
        headers: { 'content-type': 'image/png', ...(options.headers ?? {}) },
      });
    },
  };
});

import ProfileOpenGraphImage, { alt, contentType, size } from './opengraph-image';

const ORG = { slug: 'harbor-arts-foundation-ventura', name: 'Harbor Arts Foundation' };

beforeEach(() => {
  holder.organization = ORG;
  holder.reads = [];
  holder.calls = [];
});

afterEach(() => {
  vi.clearAllMocks();
});

function imageFor(slug: string) {
  return ProfileOpenGraphImage({ params: Promise.resolve({ slug }) });
}

describe('the profile opengraph-image route', () => {
  it('exports the size, content type and alt text Next.js reads', () => {
    expect(size).toEqual(OG_IMAGE_SIZE);
    expect(contentType).toBe('image/png');
    expect(alt).toContain('Ventura County Nonprofits Directory');
  });

  it("draws the organization's own name, with a cache header the CDN keeps", async () => {
    const response = await imageFor(ORG.slug);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('cache-control')).toBe(OG_IMAGE_CACHE_CONTROL);
    expect(holder.calls).toEqual([
      { title: 'Harbor Arts Foundation', headers: { 'Cache-Control': OG_IMAGE_CACHE_CONTROL } },
    ]);
    expect(holder.reads).toEqual([ORG.slug]);
  });

  it('returns an uncached 404 for a profile the page would not show', async () => {
    holder.organization = null;
    const response = await imageFor(ORG.slug);
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBeNull();
    expect(holder.calls).toEqual([]);
  });
});

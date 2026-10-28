/**
 * @vitest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OG_IMAGE_CACHE_CONTROL, OG_IMAGE_SIZE } from '@/components/home/og';
import type { PolicyPositionDetail, PolicyReadOptions } from '@/lib/data/types';

const holder = vi.hoisted(() => ({
  preview: true,
  position: null as PolicyPositionDetail | null,
  reads: [] as Array<[string, PolicyReadOptions | undefined]>,
  titles: [] as string[],
  headers: [] as Array<Record<string, string> | undefined>,
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/data', () => ({
  data: {
    getPolicyPosition: async (slug: string, options?: PolicyReadOptions) => {
      holder.reads.push([slug, options]);
      return holder.position && holder.position.slug === slug ? holder.position : null;
    },
  },
  isPreviewMode: () => holder.preview,
}));
vi.mock('@/components/home/og', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/home/og')>();
  return {
    ...actual,
    renderOgImage: async ({
      title,
      headers,
    }: {
      title: string;
      headers?: Record<string, string>;
    }) => {
      holder.titles.push(title);
      holder.headers.push(headers);
      return new Response('png', { headers: { 'content-type': 'image/png', ...(headers ?? {}) } });
    },
  };
});

import PositionOpenGraphImage, { alt, contentType, size } from './opengraph-image';

const POSITION: PolicyPositionDetail = {
  id: '33333333-3333-4333-8333-333333333333',
  slug: 'fund-the-organizations-already-doing-the-work',
  title: 'Fund the organizations already doing the work',
  summary: 'The one-line summary.',
  position_md: null,
  evidence_md: null,
  ask_md: null,
  status: 'draft',
  deadline: null,
  created_at: '2026-10-01T16:00:00Z',
  updated_at: '2026-10-01T16:00:00Z',
  signOnCount: 0,
  signedOrganizations: [],
};

beforeEach(() => {
  holder.preview = true;
  holder.position = POSITION;
  holder.reads = [];
  holder.titles = [];
  holder.headers = [];
});

afterEach(() => {
  vi.clearAllMocks();
});

function imageFor(slug: string) {
  return PositionOpenGraphImage({ params: Promise.resolve({ slug }) });
}

describe('the policy position opengraph-image route', () => {
  it('exports the size, content type and alt text Next.js reads', () => {
    expect(size).toEqual(OG_IMAGE_SIZE);
    expect(contentType).toBe('image/png');
    expect(alt).toContain('Ventura County Nonprofits Policy Agenda position');
  });

  it("draws the position's own title, not the tagline", async () => {
    const response = await imageFor(POSITION.slug);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(holder.titles).toEqual([POSITION.title]);
  });

  it('sends the image with a cache header the CDN keeps, since the route renders per request', async () => {
    const response = await imageFor(POSITION.slug);
    expect(response.headers.get('cache-control')).toBe(OG_IMAGE_CACHE_CONTROL);
    expect(holder.headers).toEqual([{ 'Cache-Control': OG_IMAGE_CACHE_CONTROL }]);
    expect(OG_IMAGE_CACHE_CONTROL).toBe('public, s-maxage=3600, stale-while-revalidate=86400');

    holder.position = null;
    const missing = await imageFor(POSITION.slug);
    expect(missing.status).toBe(404);
    expect(missing.headers.get('cache-control')).toBeNull();
  });

  it('reads drafts only in preview mode and returns 404 for a position the page would not show', async () => {
    await imageFor(POSITION.slug);
    expect(holder.reads.at(-1)).toEqual([POSITION.slug, { includeDrafts: true }]);

    holder.preview = false;
    holder.position = null;
    const response = await imageFor(POSITION.slug);
    expect(holder.reads.at(-1)).toEqual([POSITION.slug, { includeDrafts: false }]);
    expect(response.status).toBe(404);
    expect(holder.titles).toEqual([POSITION.title]);
  });
});

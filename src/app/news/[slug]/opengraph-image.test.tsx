/**
 * @vitest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OG_IMAGE_CACHE_CONTROL, OG_IMAGE_SIZE } from '@/components/home/og';
import type { DataSource } from '@/lib/data/types';

const holder = vi.hoisted(() => ({
  source: null as unknown as DataSource,
  calls: [] as Array<{ title: string; headers?: Record<string, string> }>,
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/data', () => ({
  get data() {
    return holder.source;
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

import { FixtureDataSource, type NewsFixtureRow } from '@/lib/data/fixtures';
import { makeOrganization } from '@/lib/data/test-helpers';

import StoryOpenGraphImage, { alt, contentType, size } from './opengraph-image';
import { readStory } from './story';

const NOW = new Date('2026-10-28T12:00:00Z');
const startup = makeOrganization({
  ein: '392204612',
  slug: 'startup-ventura-ventura',
  name: 'Startup Ventura',
});
const revoked = makeOrganization({
  ein: '770000009',
  slug: 'closed-clinic-ventura',
  name: 'Closed Clinic',
  irs_status: 'revoked',
});

let counter = 0;
function story(seed: Partial<NewsFixtureRow> & Pick<NewsFixtureRow, 'headline'>): NewsFixtureRow {
  counter += 1;
  return {
    id: `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`,
    org_slug: null,
    org_name: null,
    slug: `story-${counter}`,
    excerpt: null,
    body: null,
    url: null,
    external: false,
    category: null,
    featured: false,
    status: 'published',
    source: 'member',
    published_at: '2026-10-10T16:00:00Z',
    rss_guid: null,
    created_at: '2026-10-10T16:00:00Z',
    updated_at: '2026-10-10T16:00:00Z',
    ...seed,
  };
}

const MEMBER = story({
  headline: 'Twelve founders finish the program',
  org_slug: startup.slug,
  slug: 'twelve-founders-finish-the-program-2026-10-13',
});
const COALITION = story({
  headline: 'The coalition names its first Policy Agenda position',
  category: 'Coalition',
  source: 'coalition',
  slug: 'the-coalition-names-its-first-policy-agenda-position-2026-09-30',
});
const IMPORTED = story({
  headline: 'Imported from the member feed',
  org_slug: startup.slug,
  source: 'rss',
  external: true,
  url: 'https://startup.example.org/post',
  rss_guid: 'post-1',
  slug: 'imported-from-the-member-feed-2026-10-12-abcd1234',
});
const DRAFT = story({
  headline: 'A draft',
  org_slug: startup.slug,
  status: 'draft',
  slug: 'a-draft',
});
const HIDDEN_PROFILE = story({
  headline: 'From a hidden profile',
  org_slug: revoked.slug,
  slug: 'from-a-hidden-profile-2026-10-20',
});

beforeEach(() => {
  holder.calls = [];
  holder.source = new FixtureDataSource({
    organizations: [startup, revoked],
    news: [MEMBER, COALITION, IMPORTED, DRAFT, HIDDEN_PROFILE],
    policyPositions: [],
    signOns: [],
    settings: {},
    stats: {},
    now: () => NOW,
    log: { warn: () => undefined },
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

function imageFor(slug: string) {
  return StoryOpenGraphImage({ params: Promise.resolve({ slug }) });
}

describe('the story opengraph-image route', () => {
  it('exports the size, content type and alt text Next.js reads', () => {
    expect(size).toEqual(OG_IMAGE_SIZE);
    expect(contentType).toBe('image/png');
    expect(alt).toContain('Ventura County Nonprofits News');
  });

  it('draws the headline of a member story and of a coalition announcement', async () => {
    for (const item of [MEMBER, COALITION]) {
      const response = await imageFor(item.slug as string);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('image/png');
      expect(response.headers.get('cache-control')).toBe(OG_IMAGE_CACHE_CONTROL);
    }
    expect(holder.calls).toEqual([
      { title: MEMBER.headline, headers: { 'Cache-Control': OG_IMAGE_CACHE_CONTROL } },
      { title: COALITION.headline, headers: { 'Cache-Control': OG_IMAGE_CACHE_CONTROL } },
    ]);
  });

  it('is an uncached 404 wherever the story page is a 404', async () => {
    for (const slug of [IMPORTED.slug, DRAFT.slug, HIDDEN_PROFILE.slug, 'no-such-story']) {
      expect(await readStory(slug as string)).toBeNull();
      const response = await imageFor(slug as string);
      expect(response.status).toBe(404);
      expect(response.headers.get('cache-control')).toBeNull();
    }
    expect(holder.calls).toEqual([]);
  });
});

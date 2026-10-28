// @vitest-environment node
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataSource } from '@/lib/data/types';

const holder = vi.hoisted(() => ({ source: null as unknown as DataSource }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/data', () => ({
  get data() {
    return holder.source;
  },
  isPreviewMode: () => true,
}));

import { site } from '@/config/site';
import { FixtureDataSource, type NewsFixtureRow } from '@/lib/data/fixtures';
import { makeNewsItem, makeOrganization } from '@/lib/data/test-helpers';

import { FEED_ITEM_LIMIT, newsToRssItem } from './news-feed';
import { GET } from './route';

const BASE = site.url.replace(/\/+$/, '');
const NOW = new Date('2026-10-28T12:00:00Z');

const shelter = makeOrganization({
  ein: '770000001',
  slug: 'harbor-hills-shelter-ventura',
  name: 'Harbor & Hills Shelter',
  cause_areas: ['basic_needs'],
});
const orchestra = makeOrganization({
  ein: '770000002',
  slug: 'county-youth-orchestra-oxnard',
  name: 'County Youth Orchestra',
  city_normalized: 'Oxnard',
  cause_areas: ['arts_culture'],
});

let counter = 0;
function story(seed: Partial<NewsFixtureRow> & Pick<NewsFixtureRow, 'headline'>): NewsFixtureRow {
  counter += 1;
  const id = `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
  return {
    id,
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

const merged = makeOrganization({
  ein: '770000003',
  slug: 'merged-duplicate-ventura',
  name: 'Merged Duplicate',
  admin_hidden: true,
  merged_into: shelter.id,
});
/** Organizations the IRS no longer lists as active, which the public organizations policy hides. */
const revoked = makeOrganization({
  ein: '770000009',
  slug: 'closed-clinic-ventura',
  name: 'Closed Clinic',
  cause_areas: ['health'],
  irs_status: 'revoked',
});
const unlisted = makeOrganization({
  ein: '770000010',
  slug: 'missing-from-the-file-ventura',
  name: 'Missing From The File',
  irs_status: 'unknown',
});

function useNews(news: NewsFixtureRow[]) {
  holder.source = new FixtureDataSource({
    organizations: [shelter, orchestra, merged, revoked, unlisted],
    news,
    policyPositions: [],
    signOns: [],
    settings: {},
    stats: {},
    now: () => NOW,
    log: { warn: () => undefined },
  });
}

function get(query = '', headers: Record<string, string> = {}): Promise<Response> {
  return GET(new Request(`http://localhost:3300/news/feed.xml${query}`, { headers }));
}

const parser = new XMLParser({ ignoreAttributes: false, isArray: (name) => name === 'item' });

/** An item as fast-xml-parser reads it, attributes prefixed with @_. */
interface ParsedItem {
  title?: string;
  link?: string;
  guid?: { '#text': string; '@_isPermaLink': string };
  pubDate?: string;
  description?: string;
  category?: string;
  'dc:creator'?: string;
  source?: unknown;
}

function itemsOf(xml: string): ParsedItem[] {
  return parser.parse(xml).rss.channel.item ?? [];
}

const SAMPLE = [
  story({
    headline: 'Shelter & kitchen <open> before winter',
    excerpt: 'Fifty beds & hot meals <every night>.',
    org_slug: shelter.slug,
    category: 'Food, housing and crisis',
    slug: 'shelter-and-kitchen-open-before-winter-2026-10-20',
    published_at: '2026-10-20T16:00:00Z',
  }),
  story({
    headline: 'Youth orchestra fills the hall',
    excerpt: 'Imported from the orchestra feed.',
    org_slug: orchestra.slug,
    category: 'Arts and culture',
    source: 'rss',
    external: true,
    url: 'https://orchestra.example.org/news/fills-the-hall?ref=rss&utm=x',
    rss_guid: 'orchestra-1',
    slug: 'youth-orchestra-fills-the-hall-2026-10-18-abcd1234',
    published_at: '2026-10-18T16:00:00Z',
  }),
  story({
    headline: 'The coalition opens the Directory',
    excerpt: 'Every nonprofit in the county now has a profile.',
    category: 'Coalition',
    source: 'coalition',
    featured: true,
    slug: 'the-coalition-opens-the-directory-2026-10-06',
    published_at: '2026-10-06T16:00:00Z',
  }),
];

beforeEach(() => {
  useNews(SAMPLE);
});

describe('GET /news/feed.xml', () => {
  it('serves valid RSS 2.0 with the feed headers and channel fields', async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/rss+xml; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('public, s-maxage=900');
    const xml = await response.text();
    expect(XMLValidator.validate(xml)).toBe(true);
    const channel = parser.parse(xml).rss.channel;
    expect(channel.title).toBe('Ventura County Nonprofits News');
    expect(channel.link).toBe(`${BASE}/news`);
    expect(channel.description).toBe(
      "What members publish and the coalition's own announcements, in one feed.",
    );
    expect(channel.description).not.toMatch(/county.s nonprofits|every nonprofit/i);
    expect(channel.language).toBe('en-us');
    expect(channel.lastBuildDate).toBe('Tue, 20 Oct 2026 16:00:00 GMT');
    expect(channel['atom:link']['@_rel']).toBe('self');
    expect(channel['atom:link']['@_href']).toBe(`${BASE}/news/feed.xml`);
  });

  it('escapes & and < in headlines, creators and links', async () => {
    const xml = await (await get()).text();
    expect(xml).toContain('<title>Shelter &amp; kitchen &lt;open&gt; before winter</title>');
    expect(xml).toContain('<dc:creator>Harbor &amp; Hills Shelter</dc:creator>');
    expect(xml).toContain(
      '<link>https://orchestra.example.org/news/fills-the-hall?ref=rss&amp;utm=x</link>',
    );
    expect(xml).not.toMatch(/&(?!amp;|lt;|gt;|quot;)/);
    const [first] = itemsOf(xml);
    expect(first.title).toBe('Shelter & kitchen <open> before winter');
  });

  it('escapes the plain text excerpt as HTML inside the description, as readers expect', async () => {
    const xml = await (await get()).text();
    // XML-decoded, the description is HTML that shows the excerpt's own words: "<every night>"
    // reaches the reader as text, not as a tag.
    expect(xml).toContain(
      '<description>Fifty beds &amp;amp; hot meals &amp;lt;every night&amp;gt;.</description>',
    );
    const [first] = itemsOf(xml);
    expect(first.description).toBe('Fifty beds &amp; hot meals &lt;every night&gt;.');
  });

  it('links member and coalition stories to their page and RSS items to the source', async () => {
    const items = itemsOf(await (await get()).text());
    expect(items.map((item) => item.title)).toEqual([
      'Shelter & kitchen <open> before winter',
      'Youth orchestra fills the hall',
      'The coalition opens the Directory',
    ]);
    const [member, imported, coalition] = items;
    expect(member.link).toBe(`${BASE}/news/shelter-and-kitchen-open-before-winter-2026-10-20`);
    expect(imported.link).toBe('https://orchestra.example.org/news/fills-the-hall?ref=rss&utm=x');
    expect(coalition.link).toBe(`${BASE}/news/the-coalition-opens-the-directory-2026-10-06`);

    expect(member.guid).toEqual({ '#text': SAMPLE[0].id, '@_isPermaLink': 'false' });
    expect(member.pubDate).toBe('Tue, 20 Oct 2026 16:00:00 GMT');
    expect(member.category).toBe('Food, housing and crisis');
    expect(member['dc:creator']).toBe('Harbor & Hills Shelter');
    expect(imported['dc:creator']).toBe('County Youth Orchestra');
    expect(coalition['dc:creator']).toBe('Ventura County Nonprofits');
    // RSS 2.0 source names the item's source feed by its address, which is not published here.
    expect(items.every((item) => item.source === undefined)).toBe(true);
  });

  it('leaves out every story from an organization that is revoked, unknown to the IRS or missing, instead of crediting the coalition', async () => {
    useNews([
      ...SAMPLE,
      story({
        headline: 'From a revoked profile',
        excerpt: 'The organization is no longer listed.',
        org_slug: revoked.slug,
        category: 'Health',
        slug: 'from-a-revoked-profile-2026-10-25',
        published_at: '2026-10-25T16:00:00Z',
      }),
      story({
        headline: 'Imported for a revoked profile',
        org_slug: revoked.slug,
        category: 'Health',
        source: 'rss',
        external: true,
        url: 'https://clinic.example.org/post',
        rss_guid: 'clinic-1',
        slug: 'imported-for-a-revoked-profile-2026-10-26-abcd1234',
        published_at: '2026-10-26T16:00:00Z',
      }),
      story({
        headline: 'From a profile the IRS file dropped',
        org_slug: unlisted.slug,
        category: 'Health',
        slug: 'from-a-profile-the-irs-file-dropped-2026-10-27',
        published_at: '2026-10-27T16:00:00Z',
      }),
      story({
        headline: 'From an organization with no row',
        org_id: '00000000-0000-4000-8000-000770000099',
        category: 'Health',
        slug: 'from-an-organization-with-no-row-2026-10-27',
        published_at: '2026-10-27T17:00:00Z',
      }),
    ]);
    const xml = await (await get()).text();
    expect(XMLValidator.validate(xml)).toBe(true);
    for (const text of [
      'revoked profile',
      'IRS file dropped',
      'with no row',
      'Closed Clinic',
      'Missing From The File',
    ]) {
      expect(xml).not.toContain(text);
    }
    expect(itemsOf(xml)).toHaveLength(3);
    expect(parser.parse(xml).rss.channel.lastBuildDate).toBe('Tue, 20 Oct 2026 16:00:00 GMT');

    // The Health feed, where every one of them was filed, is an empty feed, not a credit to anyone.
    const health = await get('?category=Health');
    expect(health.status).toBe(200);
    const healthXml = await health.text();
    expect(XMLValidator.validate(healthXml)).toBe(true);
    expect(itemsOf(healthXml)).toHaveLength(0);
    expect(healthXml).not.toContain('Ventura County Nonprofits</dc:creator>');
  });

  it('leaves out a story an admin moderated and every story from an organization an admin hid', async () => {
    useNews([
      ...SAMPLE,
      story({
        headline: 'Hidden by an admin',
        org_slug: shelter.slug,
        moderated: true,
        published_at: '2026-10-24T16:00:00Z',
      }),
      story({
        headline: 'From a merged duplicate',
        org_slug: merged.slug,
        published_at: '2026-10-25T16:00:00Z',
      }),
      story({
        headline: 'Imported for a merged duplicate',
        org_slug: merged.slug,
        source: 'rss',
        external: true,
        url: 'https://merged.example.org/post',
        rss_guid: 'merged-1',
        slug: 'imported-for-a-merged-duplicate-2026-10-26-abcd1234',
        published_at: '2026-10-26T16:00:00Z',
      }),
    ]);
    const xml = await (await get()).text();
    expect(itemsOf(xml).map((item) => item.title)).toEqual([
      'Shelter & kitchen <open> before winter',
      'Youth orchestra fills the hall',
      'The coalition opens the Directory',
    ]);
    expect(xml).not.toContain('Merged Duplicate');
  });

  it('names no creator for a member story that comes back with no organization', () => {
    const orphan = {
      ...makeNewsItem({
        id: '66666666-6666-4666-8666-666666666666',
        org_id: '00000000-0000-4000-8000-000770000009',
        headline: 'A member story with no organization',
        slug: 'a-member-story-with-no-organization',
      }),
      organization: null,
    };
    expect(newsToRssItem(orphan, BASE).creator).toBeNull();
    expect(newsToRssItem({ ...orphan, source: 'coalition' }, BASE).creator).toBe(site.name);
  });

  it('is not cached at the edge for a request that carries a Supabase session cookie', async () => {
    const signedIn = await get('', { cookie: 'theme=dark; sb-abcdefgh-auth-token.0=base64-xyz' });
    expect(signedIn.status).toBe(200);
    expect(signedIn.headers.get('cache-control')).toBe('private, no-store');
    const reader = await get('', { cookie: 'theme=dark' });
    expect(reader.headers.get('cache-control')).toBe('public, s-maxage=900');
  });

  it('filters by category label, cause key or Coalition and names the category', async () => {
    const coalition = await (await get('?category=Coalition')).text();
    expect(XMLValidator.validate(coalition)).toBe(true);
    expect(itemsOf(coalition).map((item) => item.title)).toEqual([
      'The coalition opens the Directory',
    ]);
    const channel = parser.parse(coalition).rss.channel;
    expect(channel.title).toBe('Ventura County Nonprofits News: Coalition');
    expect(channel.link).toBe(`${BASE}/news?category=Coalition`);
    expect(channel['atom:link']['@_href']).toBe(`${BASE}/news/feed.xml?category=Coalition`);

    const byLabel = await (await get('?category=Arts%20and%20culture')).text();
    expect(itemsOf(byLabel).map((item) => item.title)).toEqual(['Youth orchestra fills the hall']);
    const byKey = await (await get('?category=arts_culture')).text();
    expect(itemsOf(byKey).map((item) => item.title)).toEqual(['Youth orchestra fills the hall']);

    const empty = await (await get('?category=Health')).text();
    expect(XMLValidator.validate(empty)).toBe(true);
    expect(itemsOf(empty)).toEqual([]);
  });

  it('answers 404 for a category that does not exist', async () => {
    const response = await get('?category=Sports');
    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
  });

  it('carries the newest 50 published items, newest first, and nothing unpublished', async () => {
    const many = Array.from({ length: 55 }, (_, index) =>
      story({
        headline: `Story ${index}`,
        org_slug: shelter.slug,
        published_at: new Date(Date.UTC(2026, 8, 1 + index, 16)).toISOString(),
      }),
    );
    const hidden = story({
      headline: 'Hidden',
      org_slug: shelter.slug,
      status: 'hidden',
      published_at: '2026-10-27T16:00:00Z',
    });
    const scheduled = story({
      headline: 'Scheduled',
      org_slug: shelter.slug,
      published_at: '2026-11-02T16:00:00Z',
    });
    useNews([...many, hidden, scheduled]);
    const items = itemsOf(await (await get()).text());
    expect(items).toHaveLength(FEED_ITEM_LIMIT);
    expect(items[0].title).toBe('Story 54');
    expect(items[49].title).toBe('Story 5');
    expect(items.map((item) => item.title)).not.toContain('Hidden');
    expect(items.map((item) => item.title)).not.toContain('Scheduled');
  });

  it('answers 503 instead of throwing when the data layer fails', async () => {
    holder.source = {
      listNews: () => Promise.reject(new Error('database down')),
    } as unknown as DataSource;
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await get();
    expect(response.status).toBe(503);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});

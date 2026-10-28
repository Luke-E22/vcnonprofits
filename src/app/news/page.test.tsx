/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataSource, ListNewsParams } from '@/lib/data/types';

const holder = vi.hoisted(() => ({
  source: null as unknown as DataSource,
  preview: true,
  push: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: holder.push, replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/news',
}));
vi.mock('@/lib/data', () => ({
  get data() {
    return holder.source;
  },
  isPreviewMode: () => holder.preview,
}));

import { FixtureDataSource, type NewsFixtureRow } from '@/lib/data/fixtures';
import { makeOrganization } from '@/lib/data/test-helpers';

import { FEED_DESCRIPTION } from './feed.xml/news-feed';
import NewsPage, { metadata } from './page';

afterEach(cleanup);

const NOW = new Date('2026-10-28T12:00:00Z');
const startup = makeOrganization({
  ein: '392204612',
  slug: 'startup-ventura-ventura',
  name: 'Startup Ventura',
  cause_areas: ['economic_opportunity'],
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

const THREE = [
  story({
    headline: 'The coalition opens the Directory',
    excerpt: 'Every nonprofit in the county now has a profile.',
    category: 'Coalition',
    source: 'coalition',
    featured: true,
    slug: 'the-coalition-opens-the-directory-2026-10-06',
    published_at: '2026-10-06T16:00:00Z',
  }),
  story({
    headline: 'Twelve founders finish the program',
    excerpt: 'A member story.',
    org_slug: startup.slug,
    category: 'Economic opportunity',
    slug: 'twelve-founders-finish-the-program-2026-10-13',
    published_at: '2026-10-13T17:00:00Z',
  }),
  story({
    headline: 'Youth orchestra fills the hall',
    excerpt: 'Imported from the orchestra feed.',
    org_slug: orchestra.slug,
    category: 'Arts and culture',
    source: 'rss',
    external: true,
    url: 'https://orchestra.example.org/fills-the-hall',
    rss_guid: 'orchestra-1',
    slug: 'youth-orchestra-fills-the-hall-2026-10-16-abcd1234',
    published_at: '2026-10-16T18:30:00Z',
  }),
];

function useNews(news: NewsFixtureRow[], organizations = [startup, orchestra]) {
  holder.source = new FixtureDataSource({
    organizations,
    news,
    policyPositions: [],
    signOns: [],
    settings: {},
    stats: {},
    now: () => NOW,
    log: { warn: () => undefined },
  });
}

async function renderPage(searchParams: Record<string, string> = {}) {
  render(await NewsPage({ searchParams: Promise.resolve(searchParams) }));
}

beforeEach(() => {
  holder.preview = true;
  holder.push.mockReset();
  useNews(THREE);
});

describe('/news', () => {
  it('has the News title and description', () => {
    expect(metadata.title).toBe('News');
    expect(metadata.description).toBe(
      "What members publish and the coalition's own announcements, in one feed.",
    );
  });

  it('describes the feed as what members and the coalition publish, never every county nonprofit', () => {
    // Only members in good standing and the coalition post or import stories (SPEC 1, 9).
    expect(metadata.description).toBe(FEED_DESCRIPTION);
    expect(metadata.description).not.toMatch(/county.s nonprofits|every nonprofit/i);
  });

  it('renders one h1, the lead, the RSS link and every published story newest first', async () => {
    await renderPage();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'News' })).toBeInTheDocument();
    expect(
      screen.getByText("What members publish and the coalition's own announcements, in one feed."),
    ).toBeInTheDocument();
    const rss = screen.getByRole('link', { name: 'Subscribe by RSS' });
    expect(rss).toHaveAttribute('href', '/news/feed.xml');
    expect(rss).toHaveClass('vcn-btn', 'vcn-btn-quiet');

    const headlines = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(headlines).toEqual([
      'Youth orchestra fills the hall',
      'Twelve founders finish the program',
      'The coalition opens the Directory',
    ]);
  });

  it('opens RSS items in a new tab, links stories to their page and gives coalition news the gold rule', async () => {
    await renderPage();
    const external = screen.getByRole('link', { name: /Youth orchestra fills the hall/ });
    expect(external).toHaveAttribute('href', 'https://orchestra.example.org/fills-the-hall');
    expect(external).toHaveAttribute('target', '_blank');
    expect(external).not.toHaveClass('vcn-news-featured');

    const member = screen.getByRole('link', { name: /Twelve founders finish the program/ });
    expect(member).toHaveAttribute('href', '/news/twelve-founders-finish-the-program-2026-10-13');
    expect(member).not.toHaveAttribute('target');

    const coalition = screen.getByRole('link', { name: /The coalition opens the Directory/ });
    expect(coalition).toHaveAttribute('href', '/news/the-coalition-opens-the-directory-2026-10-06');
    expect(coalition).toHaveClass('vcn-news-featured');
    expect(within(coalition).getByText('Featured')).toHaveClass('vcn-tag-gold');
    expect(within(coalition).getByText('Ventura County Nonprofits')).toBeInTheDocument();
  });

  it('marks preview mode and drops the notice when a database is configured', async () => {
    await renderPage();
    expect(screen.getByText('Preview mode')).toBeInTheDocument();
    cleanup();
    holder.preview = false;
    await renderPage();
    expect(screen.queryByText('Preview mode')).toBeNull();
  });

  it('filters by category, city and coalition only from the URL', async () => {
    await renderPage({ category: 'Arts and culture' });
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Youth orchestra fills the hall',
    ]);
    expect(screen.getByRole('button', { name: 'Arts and culture' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    cleanup();

    await renderPage({ city: 'Oxnard' });
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Youth orchestra fills the hall',
    ]);
    expect(screen.getByLabelText('City')).toHaveValue('Oxnard');
    cleanup();

    await renderPage({ coalition: '1' });
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'The coalition opens the Directory',
    ]);
    expect(screen.getByRole('button', { name: 'Coalition only' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('shows the empty state in voice when nothing matches', async () => {
    await renderPage({ category: 'Animals' });
    expect(screen.getByRole('heading', { level: 2, name: 'No stories match' })).toBeInTheDocument();
    expect(screen.getByText('Try another category.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Clear filters' })).toHaveAttribute('href', '/news');
  });

  it('pages 30 at a time and keeps the filters in every page link', async () => {
    const education = Array.from({ length: 35 }, (_, index) =>
      story({
        headline: `Education story ${index}`,
        category: 'Education',
        org_slug: startup.slug,
        published_at: new Date(Date.UTC(2026, 8, 1 + index, 16)).toISOString(),
      }),
    );
    useNews([...THREE, ...education]);

    await renderPage({ category: 'Education' });
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(30);
    const pages = screen.getByRole('navigation', { name: 'News pages' });
    expect(within(pages).getByRole('link', { name: '2' })).toHaveAttribute(
      'href',
      '/news?category=Education&page=2',
    );
    expect(within(pages).getByRole('link', { name: 'Next' })).toHaveAttribute(
      'href',
      '/news?category=Education&page=2',
    );
    cleanup();

    await renderPage({ category: 'Education', city: 'Ventura', page: '2' });
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(5);
    const second = screen.getByRole('navigation', { name: 'News pages' });
    expect(within(second).getByRole('link', { name: '2' })).toHaveAttribute('aria-current', 'page');
    expect(within(second).getByRole('link', { name: 'Previous' })).toHaveAttribute(
      'href',
      '/news?category=Education&city=Ventura',
    );
  });

  it('says the feed is empty without a filter to clear, and links back from past the last page', async () => {
    useNews([]);
    await renderPage();
    expect(screen.getByRole('heading', { level: 2, name: 'No stories yet' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'Stories from member organizations and the coalition appear here as they are published.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Clear filters' })).toBeNull();
    cleanup();

    useNews(THREE);
    await renderPage({ page: '5' });
    expect(
      screen.getByRole('heading', { level: 2, name: 'No stories on this page' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to the first page' })).toHaveAttribute(
      'href',
      '/news',
    );
    cleanup();

    await renderPage({ category: 'Health', page: '3' });
    expect(screen.getByRole('link', { name: 'Go to the first page' })).toHaveAttribute(
      'href',
      '/news?category=Health',
    );
  });

  it('gives empty state advice that fits the filters that are set', async () => {
    await renderPage({ city: 'Fillmore' });
    expect(screen.getByText('Try another city.')).toBeInTheDocument();
    cleanup();
    await renderPage({ category: 'Health', city: 'Fillmore' });
    expect(screen.getByText('Try another category or city.')).toBeInTheDocument();
    cleanup();
    await renderPage({ city: 'Fillmore', coalition: '1' });
    expect(screen.getByText('Try another city or turn off Coalition only.')).toBeInTheDocument();
    cleanup();
    useNews(THREE.filter((item) => item.source !== 'coalition'));
    await renderPage({ coalition: '1' });
    expect(
      screen.getByText('Turn off Coalition only to see stories from member organizations.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Clear filters' })).toHaveAttribute('href', '/news');
  });

  it('counts the postal places inside a city and the unincorporated places as their city option', async () => {
    const place = (ein: string, slug: string, city: string) =>
      makeOrganization({ ein, slug, name: `Org in ${city}`, city_normalized: city });
    const orgs = [
      place('770000011', 'org-thousand-oaks', 'Thousand Oaks'),
      place('770000012', 'org-newbury-park', 'Newbury Park (Thousand Oaks)'),
      place('770000013', 'org-westlake', 'Westlake Village'),
      place('770000014', 'org-oak-park', 'Oak Park'),
      place('770000015', 'org-ojai-valley', 'Ojai Valley'),
    ];
    const byPlace = orgs.map((org, index) =>
      story({
        headline: `From ${org.city_normalized}`,
        org_slug: org.slug,
        published_at: new Date(Date.UTC(2026, 9, 10 + index, 16)).toISOString(),
      }),
    );
    useNews(byPlace, orgs);
    const headlines = () =>
      screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);

    await renderPage({ city: 'Thousand Oaks' });
    expect(headlines()).toEqual([
      'From Westlake Village',
      'From Newbury Park (Thousand Oaks)',
      'From Thousand Oaks',
    ]);
    cleanup();
    await renderPage({ city: 'Ojai' });
    expect(headlines()).toEqual(['From Ojai Valley']);
    cleanup();
    await renderPage({ city: 'Unincorporated Ventura County' });
    expect(headlines()).toEqual(['From Oak Park']);
  });

  it('pages a city that spans several places 30 at a time, newest first', async () => {
    const oaks = makeOrganization({
      ein: '770000021',
      slug: 'org-thousand-oaks',
      name: 'Oaks Org',
      city_normalized: 'Thousand Oaks',
    });
    const newbury = makeOrganization({
      ein: '770000022',
      slug: 'org-newbury-park',
      name: 'Newbury Org',
      city_normalized: 'Newbury Park (Thousand Oaks)',
    });
    const many = Array.from({ length: 35 }, (_, index) =>
      story({
        headline: `Story ${index}`,
        org_slug: index % 2 === 0 ? oaks.slug : newbury.slug,
        published_at: new Date(Date.UTC(2026, 8, 1 + index, 16)).toISOString(),
      }),
    );
    useNews(many, [oaks, newbury]);

    await renderPage({ city: 'Thousand Oaks' });
    const first = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(first).toHaveLength(30);
    expect(first[0]).toBe('Story 34');
    expect(first[29]).toBe('Story 5');
    expect(
      within(screen.getByRole('navigation', { name: 'News pages' })).getByRole('link', {
        name: '2',
      }),
    ).toHaveAttribute('href', '/news?city=Thousand+Oaks&page=2');
    cleanup();

    await renderPage({ city: 'Thousand Oaks', page: '2' });
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Story 4',
      'Story 3',
      'Story 2',
      'Story 1',
      'Story 0',
    ]);
  });

  it('passes the city option to the data layer as one paged read', async () => {
    const calls: ListNewsParams[] = [];
    holder.source = {
      listNews: async (params: ListNewsParams) => {
        calls.push(params);
        return { items: [], total: 0, page: params.page ?? 1, perPage: 30 };
      },
    } as unknown as DataSource;
    await renderPage({ city: 'thousand oaks', category: 'Health', page: '2' });
    expect(calls).toEqual([
      { category: 'Health', city: 'Thousand Oaks', coalitionOnly: false, page: 2 },
    ]);
  });

  it('leaves out a story an admin moderated and every story from an organization an admin hid', async () => {
    const hidden = makeOrganization({
      ein: '770000031',
      slug: 'merged-duplicate-ventura',
      name: 'Merged Duplicate',
      admin_hidden: true,
      merged_into: startup.id,
    });
    useNews(
      [
        ...THREE,
        story({
          headline: 'Hidden by an admin',
          org_slug: startup.slug,
          moderated: true,
          published_at: '2026-10-21T16:00:00Z',
        }),
        story({
          headline: 'From a merged duplicate',
          org_slug: hidden.slug,
          published_at: '2026-10-22T16:00:00Z',
        }),
        story({
          headline: 'Imported for a merged duplicate',
          org_slug: hidden.slug,
          source: 'rss',
          external: true,
          url: 'https://merged.example.org/post',
          rss_guid: 'merged-1',
          slug: 'imported-for-a-merged-duplicate-2026-10-23-abcd1234',
          published_at: '2026-10-23T16:00:00Z',
        }),
      ],
      [startup, orchestra, hidden],
    );
    await renderPage();
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Youth orchestra fills the hall',
      'Twelve founders finish the program',
      'The coalition opens the Directory',
    ]);
    expect(screen.queryByText('Merged Duplicate')).toBeNull();
  });

  it('leaves out every story from an organization that is revoked, unknown to the IRS or missing', async () => {
    const revoked = makeOrganization({
      ein: '770000009',
      slug: 'closed-clinic-oxnard',
      name: 'Closed Clinic',
      city_normalized: 'Oxnard',
      cause_areas: ['health'],
      irs_status: 'revoked',
    });
    const unlisted = makeOrganization({
      ein: '770000010',
      slug: 'missing-from-the-file-oxnard',
      name: 'Missing From The File',
      city_normalized: 'Oxnard',
      irs_status: 'unknown',
    });
    useNews(
      [
        ...THREE,
        story({
          headline: 'From a revoked profile',
          org_slug: revoked.slug,
          category: 'Health',
          published_at: '2026-10-20T16:00:00Z',
        }),
        story({
          headline: 'Imported for a revoked profile',
          org_slug: revoked.slug,
          category: 'Health',
          source: 'rss',
          external: true,
          url: 'https://clinic.example.org/post',
          rss_guid: 'clinic-1',
          slug: 'imported-for-a-revoked-profile-2026-10-21-abcd1234',
          published_at: '2026-10-21T16:00:00Z',
        }),
        story({
          headline: 'From a profile the IRS file dropped',
          org_slug: unlisted.slug,
          published_at: '2026-10-22T16:00:00Z',
        }),
        story({
          headline: 'From an organization with no row',
          org_id: '00000000-0000-4000-8000-000770000099',
          published_at: '2026-10-23T16:00:00Z',
        }),
      ],
      [startup, orchestra, revoked, unlisted],
    );
    await renderPage();
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Youth orchestra fills the hall',
      'Twelve founders finish the program',
      'The coalition opens the Directory',
    ]);
    expect(screen.queryByText('Closed Clinic')).toBeNull();
    expect(screen.queryByText('Missing From The File')).toBeNull();

    // Neither does a city or category filter bring them back.
    cleanup();
    await renderPage({ city: 'Oxnard' });
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Youth orchestra fills the hall',
    ]);
    cleanup();
    await renderPage({ category: 'Health' });
    expect(screen.queryAllByRole('heading', { level: 3 })).toHaveLength(0);
    expect(screen.getByRole('heading', { level: 2, name: 'No stories match' })).toBeInTheDocument();
  });

  it('ignores filter values it does not know', async () => {
    await renderPage({ category: 'Sports', city: 'Los Angeles', page: 'two' });
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(3);
    expect(screen.getByLabelText('City')).toHaveValue('');
  });
});

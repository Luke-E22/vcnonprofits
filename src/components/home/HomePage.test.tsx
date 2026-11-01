/**
 * @vitest-environment jsdom
 */
// The home page (src/app/page.tsx, SPEC 5.1) with a mocked data layer. It lives beside the home
// components because the page file is the only part of src/app/ at the root this unit owns.
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  NewsItemWithOrg,
  PolicyPositionSummary,
  PolicyReadOptions,
  StatsData,
} from '@/lib/data/types';

const holder = vi.hoisted(() => ({
  preview: true,
  stats: null as unknown as StatsData,
  news: [] as NewsItemWithOrg[],
  positions: [] as PolicyPositionSummary[],
  policyCalls: [] as PolicyReadOptions[],
  newsLimits: [] as number[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/data', () => ({
  data: {
    getStats: async () => holder.stats,
    listLatestNews: async (limit: number) => {
      holder.newsLimits.push(limit);
      return holder.news;
    },
    listPolicyPositions: async (options: PolicyReadOptions = {}) => {
      holder.policyCalls.push(options);
      return holder.positions;
    },
  },
  isPreviewMode: () => holder.preview,
}));

import Home, { metadata } from '@/app/page';
import { site } from '@/config/site';

afterEach(cleanup);

const ORGANIZATIONS_SOURCE = 'Source: IRS Exempt Organizations Business Master File, October 2026';
const CITIES_SOURCE = 'Source: incorporated cities of Ventura County, October 2026';
const REVENUE_SOURCE = 'Source: IRS EO BMF revenue field, October 2026';

function statsOf(overrides: Partial<StatsData> = {}, sources: Partial<StatsData['sources']> = {}) {
  return {
    organizationsCount: 3855,
    citiesCount: 10,
    revenueSum: 3869560770,
    revenueCount: 2729,
    asOf: 'October 2026',
    extra: [],
    ...overrides,
    sources: {
      organizationsCount: ORGANIZATIONS_SOURCE,
      citiesCount: CITIES_SOURCE,
      revenueSum: REVENUE_SOURCE,
      revenueCount: REVENUE_SOURCE,
      ...sources,
    },
  } satisfies StatsData;
}

function storyOf(seed: Partial<NewsItemWithOrg> & Pick<NewsItemWithOrg, 'id' | 'headline'>) {
  return {
    org_id: null,
    slug: `story-${seed.id}`,
    excerpt: null,
    body: 'Body.',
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
    organization: {
      name: 'Startup Ventura',
      slug: 'startup-ventura-ventura',
      city_normalized: 'Ventura',
    },
    ...seed,
  } satisfies NewsItemWithOrg;
}

const NEWS = [
  storyOf({
    id: 'a',
    headline: 'The coalition opens the Directory',
    source: 'coalition',
    featured: true,
    category: 'Coalition',
    organization: null,
  }),
  storyOf({ id: 'b', headline: 'A member story', category: 'Economic opportunity' }),
  storyOf({
    id: 'c',
    headline: 'An imported story',
    source: 'rss',
    external: true,
    url: 'https://example.org/story',
  }),
];

function positionOf(overrides: Partial<PolicyPositionSummary> = {}): PolicyPositionSummary {
  return {
    id: '9f5a934a-345c-4b62-845f-e6519f0a7b58',
    slug: 'fund-the-organizations-already-doing-the-work',
    title: 'Fund the organizations already doing the work',
    summary: 'A one-line summary.',
    position_md: 'Position.',
    evidence_md: 'Evidence.',
    ask_md: 'The ask.',
    status: 'published',
    deadline: null,
    created_at: '2026-10-01T16:00:00Z',
    updated_at: '2026-10-01T16:00:00Z',
    signOnCount: 2,
    ...overrides,
  };
}

async function renderHome() {
  render(await Home());
}

function statBlocks(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('.vcn-stat'));
}

beforeEach(() => {
  holder.preview = true;
  holder.stats = statsOf();
  holder.news = NEWS;
  holder.positions = [positionOf()];
  holder.policyCalls = [];
  holder.newsLimits = [];
});

describe('home page', () => {
  it('keeps the Phase 0 metadata: the site name and the tagline', () => {
    expect(metadata.title).toEqual({ absolute: site.name });
    expect(metadata.description).toBe(site.tagline);
  });

  it('has exactly one h1, the display-xl headline on the navy band', async () => {
    await renderHome();
    const headings = screen.getAllByRole('heading', { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent('One voice for every nonprofit in Ventura County.');
    expect(headings[0]).toHaveClass('t-display-xl');
    expect(headings[0].closest('.vcn-on-navy')).not.toBeNull();
  });

  it('describes the pillars without claiming every county nonprofit is listed or signed on', async () => {
    await renderHome();
    const lead = document.querySelector('.vcn-on-navy .t-lead') as HTMLElement;
    expect(lead).toHaveTextContent(
      'A Policy Agenda that organizations sign, a Directory of nonprofits across the county drawn from public IRS records, a News feed of what members publish, and Donor Match for the people who give.',
    );
    expect(lead.textContent).not.toMatch(/speaks for the sector/i);
    expect(lead.textContent).not.toMatch(/the county.s nonprofits/i);
    expect(lead.textContent).not.toMatch(/\bevery\b/i);
  });

  it('keeps the hero buttons: Take the quiz first and inverted on navy, then the Directory', async () => {
    await renderHome();
    const quiz = screen.getByRole('link', { name: 'Take the quiz' });
    expect(quiz).toHaveAttribute('href', '/match');
    expect(quiz).toHaveClass('vcn-btn-primary');
    expect(quiz.closest('.vcn-on-navy')).not.toBeNull();
    const browse = screen.getByRole('link', { name: 'Browse the directory' });
    expect(browse).toHaveAttribute('href', '/directory');
    expect(browse).toHaveClass('vcn-btn-secondary');
  });

  it('shows three Stats on the band, each with its stored source', async () => {
    await renderHome();
    const stats = statBlocks();
    expect(stats).toHaveLength(3);
    expect(stats.map((stat) => stat.querySelector('.vcn-stat-value')?.textContent)).toEqual([
      '3,855',
      '10',
      '$3.9B',
    ]);
    expect(stats.map((stat) => stat.querySelector('.vcn-stat-label')?.textContent)).toEqual([
      'Nonprofits drawn from IRS records',
      'Incorporated cities',
      'Reported revenue of listed organizations',
    ]);
    expect(stats.map((stat) => stat.querySelector('.vcn-stat-source')?.textContent)).toEqual([
      ORGANIZATIONS_SOURCE,
      CITIES_SOURCE,
      REVENUE_SOURCE,
    ]);
    for (const stat of stats) expect(stat.closest('.vcn-on-navy')).not.toBeNull();
  });

  it('shows two Stats, not a placeholder, when the revenue sum is missing', async () => {
    holder.stats = statsOf({ revenueSum: null }, { revenueSum: null });
    await renderHome();
    expect(statBlocks()).toHaveLength(2);
    expect(screen.queryByText('Reported revenue of listed organizations')).toBeNull();
  });

  it('shows two Stats when the revenue sum has no source', async () => {
    holder.stats = statsOf({}, { revenueSum: null });
    await renderHome();
    expect(statBlocks()).toHaveLength(2);
    expect(screen.queryByText('$3.9B')).toBeNull();
  });

  it('never renders a Stat without a source', async () => {
    holder.stats = statsOf({}, { organizationsCount: null, citiesCount: '' });
    await renderHome();
    const stats = statBlocks();
    expect(stats).toHaveLength(1);
    for (const stat of stats) {
      expect(stat.querySelector('.vcn-stat-source')?.textContent?.trim()).toBeTruthy();
    }
    expect(screen.queryByText('3,855')).toBeNull();
  });

  it('shows the three latest stories as NewsItem cards, coalition announcements featured', async () => {
    await renderHome();
    expect(holder.newsLimits).toEqual([3]);
    const section = screen.getByRole('region', { name: 'Latest from News' });
    const cards = section.querySelectorAll('.vcn-news.vcn-news-card');
    expect(cards).toHaveLength(3);
    const coalition = within(section)
      .getByRole('heading', { name: 'The coalition opens the Directory' })
      .closest('.vcn-news');
    expect(coalition).toHaveClass('vcn-news-featured');
    expect(within(coalition as HTMLElement).getByText('Featured')).toBeInTheDocument();
    expect(within(section).getByRole('link', { name: /An imported story/ })).toHaveAttribute(
      'target',
      '_blank',
    );
    expect(within(section).getByRole('link', { name: 'All news' })).toHaveAttribute(
      'href',
      '/news',
    );
  });

  it('shows the stories the data layer returns as they come, without filtering them again', async () => {
    // Moderation and hidden organizations are the data layer's job (listLatestNews); the page
    // asks for three and renders what comes back, in order. Four stories, one of them marked
    // moderated, tell a pass-through apart from a page that slices or filters on its own: both
    // would drop a card here.
    holder.news = [
      NEWS[1],
      NEWS[0],
      storyOf({ id: 'd', headline: 'A story marked moderated', moderated: true }),
      NEWS[2],
    ];
    await renderHome();
    expect(holder.newsLimits).toEqual([3]);
    const section = screen.getByRole('region', { name: 'Latest from News' });
    expect(section.querySelectorAll('.vcn-news.vcn-news-card')).toHaveLength(4);
    expect(
      within(section)
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual([
      'A member story',
      'The coalition opens the Directory',
      'A story marked moderated',
      'An imported story',
    ]);
    expect(within(section).getAllByText('Startup Ventura')).toHaveLength(3);
    expect(within(section).getByText(site.name)).toBeInTheDocument();
  });

  it('leaves the news section out entirely when there are no stories', async () => {
    holder.news = [];
    await renderHome();
    expect(screen.queryByText('Latest from News')).toBeNull();
    expect(screen.queryByRole('link', { name: 'All news' })).toBeNull();
  });

  it('teases the newest position with its sign-on count and a quiet Read the position button', async () => {
    holder.positions = [
      positionOf(),
      positionOf({ id: 'older', slug: 'older', title: 'An older position' }),
    ];
    await renderHome();
    const teaser = screen.getByRole('region', {
      name: 'Fund the organizations already doing the work',
    });
    expect(within(teaser).getByText('Policy Agenda')).toHaveClass('t-label');
    expect(within(teaser).getByText('Signed by 2 organizations')).toBeInTheDocument();
    const read = within(teaser).getByRole('link', { name: 'Read the position' });
    expect(read).toHaveAttribute(
      'href',
      '/about/policy/fund-the-organizations-already-doing-the-work',
    );
    expect(read).toHaveClass('vcn-btn-quiet');
    expect(within(teaser).queryByText('Draft')).toBeNull();
    expect(screen.queryByText('An older position')).toBeNull();
  });

  it('reads drafts only in preview mode and marks a draft with the gold Draft Tag', async () => {
    holder.positions = [positionOf({ status: 'draft', signOnCount: 0 })];
    await renderHome();
    expect(holder.policyCalls).toEqual([{ includeDrafts: true }]);
    const draft = screen.getByText('Draft');
    expect(draft).toHaveClass('vcn-tag', 'vcn-tag-gold');
    expect(screen.getByText('No organization has signed yet.')).toBeInTheDocument();

    cleanup();
    holder.preview = false;
    holder.policyCalls = [];
    holder.positions = [positionOf()];
    await renderHome();
    expect(holder.policyCalls).toEqual([{ includeDrafts: false }]);
  });

  it('shows a gold deadline Tag on the teaser when the position has a deadline', async () => {
    holder.positions = [positionOf({ deadline: '2026-11-24' })];
    await renderHome();
    expect(screen.getByText('Deadline Nov 24, 2026')).toHaveClass('vcn-tag-gold');
  });

  it('leaves the teaser out when there is no position', async () => {
    holder.positions = [];
    await renderHome();
    expect(screen.queryByText('Read the position')).toBeNull();
    expect(screen.queryByText('Policy Agenda')).toBeNull();
  });

  it('ends with the member strip: the heading, one sentence and a secondary button to /claim', async () => {
    await renderHome();
    const strip = screen.getByRole('region', { name: 'Claim your profile' });
    expect(within(strip).getByRole('heading', { level: 2 })).toHaveClass('t-heading-1');
    expect(within(strip).getByText(/^Claim your organization.s profile/)).toBeInTheDocument();
    const button = within(strip).getByRole('link', { name: 'Find your organization' });
    expect(button).toHaveAttribute('href', '/claim');
    expect(button).toHaveClass('vcn-btn-secondary');
  });

  it('sets the member strip button on a raised panel, never straight on the wash band', async () => {
    // The band carries the sand wash gradient; the secondary button label sits on a raised panel.
    await renderHome();
    const strip = screen.getByRole('region', { name: 'Claim your profile' });
    expect(strip).toHaveClass('vcn-gradient-wash');
    const button = within(strip).getByRole('link', { name: 'Find your organization' });
    let ground: Element | null = button;
    while (
      ground &&
      !/(^|\s)(bg-surface(-raised|-sunken)?|vcn-gradient-wash)(\s|$)/.test(ground.className)
    ) {
      ground = ground.parentElement;
    }
    expect(ground).not.toBe(strip);
    expect(ground).toHaveClass('bg-surface-raised', 'rounded-lg', 'border-line');
  });
});

/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataSource } from '@/lib/data/types';

const holder = vi.hoisted(() => ({ source: null as unknown as DataSource }));
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/news',
}));
vi.mock('@/lib/data', () => ({
  get data() {
    return holder.source;
  },
  isPreviewMode: () => true,
}));

import { FixtureDataSource, type NewsFixtureRow } from '@/lib/data/fixtures';
import { makeNewsItem, makeOrganization } from '@/lib/data/test-helpers';

import StoryPage, { generateMetadata } from './page';

afterEach(cleanup);

const NOW = new Date('2026-10-28T12:00:00Z');
const startup = makeOrganization({
  ein: '392204612',
  slug: 'startup-ventura-ventura',
  name: 'Startup Ventura',
  cause_areas: ['economic_opportunity'],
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
  excerpt: 'Twelve founders finished the spring program in Ventura.',
  body: 'Twelve founders finished the spring program in Ventura.\n\n## What comes next\n\nApplications for the fall open in **November**.',
  org_slug: startup.slug,
  category: 'Economic opportunity',
  slug: 'twelve-founders-finish-the-program-2026-10-13',
  published_at: '2026-10-13T17:00:00Z',
});
const OLDER_MEMBER = Array.from({ length: 6 }, (_, index) =>
  story({
    headline: `Earlier member story ${index}`,
    org_slug: startup.slug,
    category: 'Economic opportunity',
    slug: `earlier-member-story-${index}`,
    published_at: new Date(Date.UTC(2026, 8, 1 + index, 16)).toISOString(),
  }),
);
const IMPORTED = story({
  headline: 'Imported from the member feed',
  org_slug: startup.slug,
  source: 'rss',
  external: true,
  url: 'https://startup.example.org/post',
  rss_guid: 'post-1',
  slug: 'imported-from-the-member-feed-2026-10-12-abcd1234',
  published_at: '2026-10-12T16:00:00Z',
});
const COALITION = story({
  headline: 'The coalition opens the Directory',
  excerpt: 'Every nonprofit in the county now has a profile.',
  body: 'Every nonprofit in the county now has a profile.',
  category: 'Coalition',
  source: 'coalition',
  featured: true,
  slug: 'the-coalition-opens-the-directory-2026-10-06',
  published_at: '2026-10-06T16:00:00Z',
});
const EARLIER_COALITION = story({
  headline: 'The coalition names its first Policy Agenda position',
  category: 'Coalition',
  source: 'coalition',
  slug: 'the-coalition-names-its-first-policy-agenda-position-2026-09-30',
  published_at: '2026-09-30T16:00:00Z',
});
/** A member story from an organization whose IRS status is revoked, so the public cannot see it. */
const HIDDEN_PROFILE = story({
  headline: 'From a hidden profile',
  body: 'The organization is no longer listed.',
  org_slug: revoked.slug,
  category: 'Health',
  slug: 'from-a-hidden-profile-2026-10-20',
  published_at: '2026-10-20T16:00:00Z',
});
/** A member story from an organization the last IRS file no longer carried (status unknown). */
const UNLISTED_PROFILE = story({
  headline: 'From a profile the IRS file dropped',
  body: 'The organization is missing from the latest file.',
  org_slug: unlisted.slug,
  slug: 'from-a-profile-the-irs-file-dropped-2026-10-21',
  published_at: '2026-10-21T16:00:00Z',
});
/** A member story whose org_id matches no organization row at all. */
const NO_ORGANIZATION = story({
  headline: 'From an organization with no row',
  body: 'No organization row matches this story.',
  org_id: '00000000-0000-4000-8000-000770000099',
  slug: 'from-an-organization-with-no-row-2026-10-22',
  published_at: '2026-10-22T16:00:00Z',
});
const DRAFT = story({
  headline: 'A draft',
  org_slug: startup.slug,
  status: 'draft',
  slug: 'a-draft',
});

beforeEach(() => {
  holder.source = new FixtureDataSource({
    organizations: [startup],
    news: [MEMBER, ...OLDER_MEMBER, IMPORTED, COALITION, DRAFT],
    policyPositions: [],
    signOns: [],
    settings: {},
    stats: {},
    now: () => NOW,
    log: { warn: () => undefined },
  });
});

function props(slug: string) {
  return { params: Promise.resolve({ slug }) };
}

async function renderStory(slug: string) {
  render(await StoryPage(props(slug)));
}

describe('/news/[slug]', () => {
  it('renders a member story: source line, long date, category, the h1 and the body', async () => {
    await renderStory(MEMBER.slug as string);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    const article = screen.getByRole('article');
    expect(
      within(article).getByRole('heading', {
        level: 1,
        name: 'Twelve founders finish the program',
      }),
    ).toHaveClass('t-display');
    expect(within(article).getByRole('link', { name: 'Startup Ventura' })).toHaveAttribute(
      'href',
      '/directory/startup-ventura-ventura',
    );
    const time = within(article).getByText('October 13, 2026');
    expect(time.tagName).toBe('TIME');
    expect(time).toHaveAttribute('dateTime', '2026-10-13T17:00:00Z');
    expect(within(article).getByText('Economic opportunity')).toHaveClass('vcn-tag');
    expect(
      within(article).getByRole('heading', { level: 3, name: 'What comes next' }),
    ).toBeInTheDocument();
    expect(within(article).getByText('November').tagName).toBe('STRONG');
  });

  it('gives the source link a 44px target without making the metadata row taller', async () => {
    await renderStory(MEMBER.slug as string);
    const link = within(screen.getByRole('article')).getByRole('link', { name: 'Startup Ventura' });
    // An invisible ::before box, h-11 and min-w-11 (44px) and centered on the link, is the target,
    // the way button.vcn-tag extends a filter chip in ui.css.
    expect(link).toHaveClass(
      't-body-strong',
      'relative',
      'before:absolute',
      'before:top-1/2',
      'before:left-1/2',
      'before:h-11',
      'before:w-full',
      'before:min-w-11',
      'before:-translate-x-1/2',
      'before:-translate-y-1/2',
    );
    // The link stays one line of text, so neither it nor its row grows to 44px.
    expect(link).not.toHaveClass('min-h-11');
    expect(link).not.toHaveClass('inline-flex');
    const row = link.parentElement as HTMLElement;
    expect(row).toHaveClass('t-body-sm', 'flex', 'items-center', 'gap-y-space-2');
    expect(row.className).not.toMatch(/\bmin-h-|\bh-11\b|\bpy-/);
    // The date and the category Tag beside it are not links or buttons.
    expect(within(row).getAllByRole('link')).toEqual([link]);
    expect(within(row).queryByRole('button')).toBeNull();
  });

  it('lists up to five other published stories from the organization', async () => {
    await renderStory(MEMBER.slug as string);
    const more = screen.getByRole('region', { name: 'More from Startup Ventura' });
    const headlines = within(more)
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent);
    expect(headlines).toHaveLength(5);
    expect(headlines).not.toContain('Twelve founders finish the program');
    expect(headlines).not.toContain('A draft');
    expect(headlines[0]).toBe('Imported from the member feed');
    expect(
      within(more).getByRole('link', { name: /Imported from the member feed/ }),
    ).toHaveAttribute('target', '_blank');
    expect(screen.getByRole('link', { name: 'All news' })).toHaveAttribute('href', '/news');
  });

  it('signs a coalition story with the site name instead of an organization link', async () => {
    await renderStory(COALITION.slug as string);
    const article = screen.getByRole('article');
    expect(within(article).getByText('Ventura County Nonprofits').tagName).toBe('SPAN');
    expect(within(article).queryByRole('link', { name: 'Ventura County Nonprofits' })).toBeNull();
    expect(within(article).getByText('Coalition')).toHaveClass('vcn-tag');
    expect(screen.queryByRole('region', { name: /More from/ })).toBeNull();
  });

  it('lists other coalition stories under a coalition story, never a hidden member story', async () => {
    holder.source = new FixtureDataSource({
      organizations: [startup, revoked, unlisted],
      news: [
        MEMBER,
        COALITION,
        EARLIER_COALITION,
        HIDDEN_PROFILE,
        UNLISTED_PROFILE,
        NO_ORGANIZATION,
      ],
      policyPositions: [],
      signOns: [],
      settings: {},
      stats: {},
      now: () => NOW,
      log: { warn: () => undefined },
    });
    await renderStory(COALITION.slug as string);
    const more = screen.getByRole('region', { name: 'More from Ventura County Nonprofits' });
    expect(
      within(more)
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(['The coalition names its first Policy Agenda position']);
    expect(screen.queryByText('Closed Clinic')).toBeNull();
    expect(screen.queryByText('Missing From The File')).toBeNull();
  });

  it('is a 404 for a member story from an organization that is revoked, unknown to the IRS or missing', async () => {
    holder.source = new FixtureDataSource({
      organizations: [startup, revoked, unlisted],
      news: [MEMBER, COALITION, HIDDEN_PROFILE, UNLISTED_PROFILE, NO_ORGANIZATION],
      policyPositions: [],
      signOns: [],
      settings: {},
      stats: {},
      now: () => NOW,
      log: { warn: () => undefined },
    });
    for (const hidden of [HIDDEN_PROFILE, UNLISTED_PROFILE, NO_ORGANIZATION]) {
      await expect(StoryPage(props(hidden.slug as string))).rejects.toThrow('NEXT_NOT_FOUND');
      expect((await generateMetadata(props(hidden.slug as string))).title).toBe('Story not found');
    }
  });

  it('is a 404 for a story an admin moderated and for a story from an organization an admin hid', async () => {
    const hidden = makeOrganization({
      ein: '770000031',
      slug: 'merged-duplicate-ventura',
      name: 'Merged Duplicate',
      admin_hidden: true,
      merged_into: startup.id,
    });
    const moderated = story({
      headline: 'Hidden by an admin',
      org_slug: startup.slug,
      moderated: true,
      slug: 'hidden-by-an-admin',
    });
    const fromHidden = story({
      headline: 'From a merged duplicate',
      org_slug: hidden.slug,
      slug: 'from-a-merged-duplicate',
    });
    holder.source = new FixtureDataSource({
      organizations: [startup, hidden],
      news: [MEMBER, moderated, fromHidden],
      policyPositions: [],
      signOns: [],
      settings: {},
      stats: {},
      now: () => NOW,
      log: { warn: () => undefined },
    });
    for (const slug of ['hidden-by-an-admin', 'from-a-merged-duplicate']) {
      await expect(StoryPage(props(slug))).rejects.toThrow('NEXT_NOT_FOUND');
      expect((await generateMetadata(props(slug))).title).toBe('Story not found');
    }
    // Nor is the moderated story listed under More from on the organization's other story.
    await renderStory(MEMBER.slug as string);
    expect(screen.queryByRole('region', { name: /More from/ })).toBeNull();
  });

  it('never credits a member story that comes back with no organization to the coalition', async () => {
    const orphan = {
      ...makeNewsItem({
        id: '55555555-5555-4555-8555-555555555555',
        org_id: '00000000-0000-4000-8000-000770000009',
        headline: 'A member story with no organization',
        slug: 'a-member-story-with-no-organization',
      }),
      organization: null,
    };
    holder.source = {
      getNewsBySlug: async () => orphan,
      listNews: async () => ({ items: [], total: 0, page: 1, perPage: 6 }),
      listNewsForOrganization: async () => [],
    } as unknown as DataSource;
    await expect(StoryPage(props(orphan.slug as string))).rejects.toThrow('NEXT_NOT_FOUND');
    expect((await generateMetadata(props(orphan.slug as string))).title).toBe('Story not found');
  });

  it('is a 404 for an RSS item, a draft and a slug that does not exist', async () => {
    await expect(StoryPage(props(IMPORTED.slug as string))).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(StoryPage(props('a-draft'))).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(StoryPage(props('no-such-story'))).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('builds metadata from the headline and excerpt as an article', async () => {
    const metadata = await generateMetadata(props(MEMBER.slug as string));
    expect(metadata.title).toBe('Twelve founders finish the program');
    expect(metadata.description).toBe('Twelve founders finished the spring program in Ventura.');
    expect(metadata.openGraph).toMatchObject({
      type: 'article',
      title: 'Twelve founders finish the program',
      description: 'Twelve founders finished the spring program in Ventura.',
      url: '/news/twelve-founders-finish-the-program-2026-10-13',
      publishedTime: '2026-10-13T17:00:00Z',
    });
    // Next attaches ./opengraph-image.tsx (the headline on navy) only while this segment's
    // openGraph has no images key; with one, a shared story would carry no image at all.
    expect(metadata.openGraph).not.toHaveProperty('images');
    expect(metadata).not.toHaveProperty('twitter');
    expect((await generateMetadata(props(IMPORTED.slug as string))).title).toBe('Story not found');
  });

  it('escapes the structured data so a headline cannot close the script tag', async () => {
    holder.source = new FixtureDataSource({
      organizations: [startup],
      news: [
        story({ headline: 'A </script><b>x</b> headline', slug: 'tricky', org_slug: startup.slug }),
      ],
      policyPositions: [],
      signOns: [],
      settings: {},
      stats: {},
      now: () => NOW,
      log: { warn: () => undefined },
    });
    const { container } = render(await StoryPage(props('tricky')));
    const script = container.querySelector('script[type="application/ld+json"]');
    expect(script?.innerHTML).not.toContain('</script>');
    expect(JSON.parse(script?.textContent ?? '{}')).toMatchObject({
      '@type': 'NewsArticle',
      headline: 'A </script><b>x</b> headline',
    });
  });
});

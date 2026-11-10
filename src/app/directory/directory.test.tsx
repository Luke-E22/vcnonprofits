/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SitemapRecords } from '@/lib/data';
import type { NewsFixtureRow } from '@/lib/data/fixtures';
import type { DataSource } from '@/lib/data/types';
import type { Organization, PolicyPosition } from '@/lib/supabase/types';

// Rows for a small FixtureDataSource. Names, EINs and addresses are made up for the tests.
const rows = vi.hoisted(() => {
  function org(seed: Record<string, unknown> & { ein: string; slug: string; name: string }) {
    return {
      id: `00000000-0000-4000-8000-000${seed.ein}`,
      sort_name: null,
      street: null,
      city: null,
      state: 'CA',
      zip: null,
      city_normalized: 'Ventura',
      website: null,
      phone: null,
      mission: null,
      description: null,
      logo_path: null,
      ntee_code: null,
      cause_areas: [],
      subsection: '03',
      foundation_code: '15',
      revenue_amount: null,
      revenue_band: null,
      revenue_source: 'irs_bmf',
      revenue_tax_period: null,
      propublica_url: null,
      propublica_checked_at: null,
      ruling_year: null,
      irs_status: 'active',
      claimed_by: null,
      verified: false,
      featured: false,
      featured_comped: false,
      founding_partner: false,
      donate_url: null,
      donor_match_eligible: true,
      match_vector: null,
      cities_served: [],
      countywide: false,
      source: 'irs_bmf',
      irs_last_seen_at: '2026-10-01T00:00:00Z',
      search_tsv: null,
      created_at: '2026-10-01T00:00:00Z',
      updated_at: '2026-10-01T00:00:00Z',
      ...seed,
    };
  }

  const organizations = [
    org({
      ein: '990000001',
      slug: 'harbor-arts-foundation-ventura',
      name: 'Harbor Arts Foundation',
      street: '100 Harbor Blvd',
      city: 'Ventura',
      zip: '93001-0001',
      city_normalized: 'Ventura',
      cause_areas: ['arts_culture', 'youth'],
      revenue_band: '$1M to $5M',
      ruling_year: 1990,
      website: 'https://harborarts.example.org',
      donate_url: 'https://harborarts.example.org/give',
      mission: 'Music lessons for every kid in Ventura.',
      description: '## Programs\n\nWe teach strings and brass after school.',
      verified: true,
      featured: true,
      founding_partner: true,
      claimed_by: '11111111-1111-4111-8111-111111111111',
      verified_at: '2026-10-20T17:00:00Z',
      updated_at: '2026-10-21T00:00:00Z',
    }),
    org({
      ein: '990000002',
      slug: 'oxnard-neighbors-league-oxnard',
      name: 'Oxnard Neighbors League',
      city: 'Oxnard',
      city_normalized: 'Oxnard',
      subsection: '04',
      cause_areas: ['community_civic'],
      revenue_band: null,
      ruling_year: null,
    }),
    org({
      ein: '990000003',
      slug: 'ojai-valley-food-pantry-oak-view',
      name: 'Ojai Valley Food Pantry',
      city: 'Oak View',
      city_normalized: 'Ojai Valley',
      cause_areas: ['basic_needs'],
      revenue_band: 'Small organization',
      mission: 'Groceries for families in the Ojai Valley.',
    }),
    org({
      ein: '990000004',
      slug: 'ojai-youth-choir-ojai',
      name: 'Ojai Youth Choir',
      city: 'Ojai',
      city_normalized: 'Ojai',
      cause_areas: ['arts_culture', 'youth'],
      revenue_band: 'Under $250K',
    }),
    org({
      ein: '990000005',
      slug: 'conejo-cats-script-newbury-park',
      name: 'Conejo Cats </script><script>alert(1)</script>',
      city: 'Newbury Park',
      city_normalized: 'Newbury Park (Thousand Oaks)',
      cause_areas: ['animals'],
      revenue_band: '$250K to $1M',
      revenue_source: 'propublica',
      revenue_tax_period: '202406',
    }),
    org({
      ein: '990000006',
      slug: 'closed-shelter-ventura',
      name: 'Closed Shelter',
      irs_status: 'revoked',
    }),
    org({
      ein: '990000007',
      slug: 'piru-river-park-alliance-piru',
      name: 'Piru River Park Alliance',
      city: 'Piru',
      city_normalized: 'Piru',
      cause_areas: ['environment'],
      mission: 'Trail work along the river.',
      updated_at: '2026-10-02T00:00:00Z',
    }),
    org({
      ein: '990000008',
      slug: 'oak-park-seniors-circle-oak-park',
      name: 'Oak Park Seniors Circle',
      city: 'Oak Park',
      city_normalized: 'Oak Park',
      cause_areas: ['seniors'],
    }),
  ];

  const news = [
    {
      id: '0f0f0f0f-0000-4000-8000-000000000001',
      org_slug: 'harbor-arts-foundation-ventura',
      slug: 'harbor-arts-spring-concert-2026-10-12',
      headline: 'Harbor Arts announces its spring concert',
      excerpt: 'Students perform at the harbor in May.',
      body: 'Students perform at the harbor in May.',
      url: null,
      external: false,
      category: 'Arts and culture',
      featured: false,
      status: 'published',
      source: 'member',
      published_at: '2026-10-12T16:00:00Z',
      rss_guid: null,
      created_at: '2026-10-12T16:00:00Z',
      updated_at: '2026-10-12T16:00:00Z',
    },
  ];

  const stats = [
    {
      key: 'stats.as_of',
      value: {
        value: 'October 2026',
        source: 'Source: IRS Exempt Organizations Business Master File, October 2026',
      },
    },
  ];

  const policyPositions = [
    {
      id: '0e0e0e0e-0000-4000-8000-000000000001',
      slug: 'keep-the-parks-open',
      title: 'Keep the parks open',
      summary: null,
      position_md: null,
      evidence_md: null,
      ask_md: null,
      status: 'published',
      deadline: null,
      created_at: '2026-10-02T00:00:00Z',
      updated_at: '2026-10-05T00:00:00Z',
    },
    {
      id: '0e0e0e0e-0000-4000-8000-000000000002',
      slug: 'a-draft-position',
      title: 'A draft position',
      summary: null,
      position_md: null,
      evidence_md: null,
      ask_md: null,
      status: 'draft',
      deadline: null,
      created_at: '2026-10-03T00:00:00Z',
      updated_at: '2026-10-03T00:00:00Z',
    },
  ];

  return { organizations, news, stats, policyPositions };
});

vi.mock('server-only', () => ({}));

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  },
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/lib/data', async () => {
  const { FixtureDataSource } = await import('@/lib/data/fixtures');
  const source = new FixtureDataSource({
    organizations: rows.organizations as unknown as Organization[],
    news: rows.news as unknown as NewsFixtureRow[],
    policyPositions: rows.policyPositions as unknown as PolicyPosition[],
    signOns: [],
    settings: {},
    stats: rows.stats,
    now: () => new Date('2026-10-28T12:00:00Z'),
    log: { warn: () => {} },
  });
  return { data: source, isPreviewMode: () => true };
});

import { site } from '@/config/site';
import { data } from '@/lib/data';
import robots from '@/app/robots';
import sitemap, { revalidate as sitemapRevalidate } from '@/app/sitemap';
import { EMPTY_FILTERS } from '@/components/directory/params';

import DirectoryPage, { generateMetadata as directoryMetadata } from './page';
import OrganizationPage, { generateMetadata as profileMetadata } from './[slug]/page';
import {
  logoUrl,
  organizationJsonLd,
  profileDescription,
  profileDonateNote,
  profileFilingCaption,
  safeExternalUrl,
  serializeJsonLd,
  taxPeriodLabel,
} from './[slug]/profile';
import { countLine, DIRECTORY_DESCRIPTION, DIRECTORY_LEAD } from './copy';
import { newestModified, recordEntries } from './sitemap-entries';
import { searchDirectory } from './search';

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(cleanup);

const origin = site.url.replace(/\/+$/, '');

function directory(params: Record<string, string | string[]> = {}) {
  return DirectoryPage({ searchParams: Promise.resolve(params) });
}

function profile(slug: string) {
  return OrganizationPage({ params: Promise.resolve({ slug }) });
}

function cardNames(): string[] {
  return screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent ?? '');
}

describe('/directory', () => {
  it('lists every active organization with the count line, its source and the grid', async () => {
    const { container } = render(await directory());
    expect(screen.getByRole('heading', { level: 1, name: 'Directory' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Find a nonprofit' })).toBeInTheDocument();
    const count = screen.getByText('7 organizations');
    expect(count).toHaveClass('t-body-sm');
    expect(
      screen.getByText(
        'Source: IRS Exempt Organizations Business Master File, October 2026. Missions come from each organization or its latest IRS filing.',
      ),
    ).toHaveClass('t-caption');
    expect(container.querySelector('.vcn-org-grid')?.children).toHaveLength(7);
    // Verified first, then name; the revoked organization is not listed.
    expect(cardNames()[0]).toBe('Harbor Arts Foundation');
    expect(cardNames()).not.toContain('Closed Shelter');
    expect(screen.queryByRole('link', { name: 'Clear filters' })).toBeNull();
  });

  it('shows the Verified and Featured Tags on a card and links it to the profile', async () => {
    render(await directory());
    const card = screen.getByRole('link', { name: /Harbor Arts Foundation/ });
    expect(card).toHaveAttribute('href', '/directory/harbor-arts-foundation-ventura');
    expect(within(card).getByText('Verified')).toHaveClass('vcn-tag-kelp');
    expect(within(card).getByText('Featured')).toHaveClass('vcn-tag-gold');
  });

  it('says how many organizations match a search', async () => {
    render(await directory({ q: 'food' }));
    expect(screen.getByText('1 organization matches')).toBeInTheDocument();
    expect(cardNames()).toEqual(['Ojai Valley Food Pantry']);
  });

  it('says where missions come from under search results too', async () => {
    render(await directory({ q: 'food' }));
    expect(
      screen.getByText(/Missions come from each organization or its latest IRS filing\.$/),
    ).toHaveClass('t-caption', 'text-ink-muted');
  });

  it('keeps the missions sentence off a profile, whose text has its own source line', async () => {
    render(await profile('harbor-arts-foundation-ventura'));
    expect(screen.queryByText(/Missions come from/)).toBeNull();
  });

  it('finds an organization by EIN with or without the dash', async () => {
    render(await directory({ q: '99-0000004' }));
    expect(cardNames()).toEqual(['Ojai Youth Choir']);
  });

  it('counts a city with its postal places and shows the pressed filters', async () => {
    render(await directory({ city: 'Ojai', cause: 'youth' }));
    expect(screen.getByText('1 organization matches')).toBeInTheDocument();
    cleanup();
    render(await directory({ city: 'Ojai' }));
    expect(screen.getByText('2 organizations match')).toBeInTheDocument();
    expect(cardNames()).toEqual(['Ojai Valley Food Pantry', 'Ojai Youth Choir']);
    const city = screen.getByRole('group', { name: 'City' });
    expect(within(city).getByRole('button', { name: 'Ojai' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('link', { name: 'Clear filters' })).toHaveAttribute(
      'href',
      '/directory',
    );
  });

  it('searches the unincorporated places together for Unincorporated Ventura County', async () => {
    render(await directory({ city: 'Unincorporated Ventura County' }));
    expect(screen.getByText('2 organizations match')).toBeInTheDocument();
    expect(cardNames()).toEqual(['Oak Park Seniors Circle', 'Piru River Park Alliance']);
    cleanup();

    // "park" also matches Newbury Park (Thousand Oaks), which the city option leaves out.
    render(await directory({ city: 'Unincorporated Ventura County', q: 'park' }));
    expect(screen.getByText('2 organizations match')).toBeInTheDocument();
    expect(cardNames()).toHaveLength(2);
    expect(cardNames()).not.toContain('Conejo Cats </script><script>alert(1)</script>');
  });

  it('shows the empty state in voice when nothing matches', async () => {
    render(await directory({ q: 'zzqqxx' }));
    expect(screen.getByRole('heading', { name: 'No organizations match' })).toBeInTheDocument();
    expect(screen.getByText('Try a wider search or a different city.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Clear the search' })).toHaveAttribute(
      'href',
      '/directory',
    );
    expect(screen.queryByText(/^\d[\d,]* organizations?/)).toBeNull();
  });

  it('offers one Clear filters link when filters empty the list', async () => {
    render(await directory({ city: 'Fillmore' }));
    expect(screen.getByRole('heading', { name: 'No organizations match' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Clear filters' })).toHaveLength(1);
    cleanup();

    render(await directory({ q: 'zzqqxx', city: 'Ojai' }));
    expect(screen.getAllByRole('link', { name: 'Clear filters' })).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Clear filters' })).toHaveAttribute(
      'href',
      '/directory?q=zzqqxx',
    );
    expect(screen.getByRole('link', { name: 'Clear the search and filters' })).toHaveAttribute(
      'href',
      '/directory',
    );
  });

  it('sends a page past the end to the last page there is', async () => {
    await expect(directory({ q: 'food', page: '7' })).rejects.toThrow(
      /^NEXT_REDIRECT \/directory\?q=food$/,
    );

    // 60 matches make three pages of 24. The data layer reports 0 past the end, so page 1 is read.
    const card = (await data.searchOrganizations({ page: 1 })).items[0];
    const spy = vi.spyOn(data, 'searchOrganizations').mockImplementation(async (params) => {
      const page = params.page ?? 1;
      const inRange = page <= 3;
      return { items: inRange ? [card] : [], total: inRange ? 60 : 0, page, perPage: 24 };
    });
    try {
      await expect(directory({ q: 'food', page: '7' })).rejects.toThrow(
        /^NEXT_REDIRECT \/directory\?q=food&page=3$/,
      );
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });

  it('takes the last page of a city list from the total the data layer reports', async () => {
    const spy = vi.spyOn(data, 'searchOrganizations');
    try {
      await expect(directory({ city: 'Thousand Oaks', page: '99' })).rejects.toThrow(
        /^NEXT_REDIRECT \/directory\?city=Thousand\+Oaks$/,
      );
      // Preview mode reports the total past the end, so one read decides the redirect.
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0][0]).toMatchObject({ city: 'Thousand Oaks', page: 99 });
    } finally {
      spy.mockRestore();
    }
  });

  it('counts a city option with every place it covers in one read', async () => {
    const spy = vi.spyOn(data, 'searchOrganizations');
    try {
      render(await directory({ city: 'Thousand Oaks' }));
      expect(screen.getByText('1 organization matches')).toBeInTheDocument();
      expect(cardNames()).toEqual(['Conejo Cats </script><script>alert(1)</script>']);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('titles the page Directory, or Search: <q> for a search', async () => {
    const plain = await directoryMetadata({ searchParams: Promise.resolve({}) });
    expect(plain.title).toBe('Directory');
    expect(plain.description).toBe(DIRECTORY_DESCRIPTION);
    expect(plain.robots).toBeUndefined();
    const search = await directoryMetadata({ searchParams: Promise.resolve({ q: 'food' }) });
    expect(search.title).toBe('Search: food');
    expect(search.robots).toEqual({ index: false, follow: true });
  });

  it('says the Directory holds nonprofits drawn from IRS records, never every county nonprofit', async () => {
    // The import keeps subsections 03, 04 and 06 and hides revoked organizations, so neither the
    // lead nor the description may claim every nonprofit in the county (home, About and /terms).
    render(await directory());
    const lead = screen.getByText(DIRECTORY_LEAD);
    expect(lead).toHaveClass('t-lead');
    expect(DIRECTORY_LEAD).toMatch(/drawn from public IRS records/);
    const { description } = await directoryMetadata({ searchParams: Promise.resolve({}) });
    for (const text of [lead.textContent ?? '', String(description)]) {
      expect(text).not.toMatch(/every nonprofit|the county.s nonprofits/i);
    }
  });

  it('words the count line for the whole list and for a match', () => {
    expect(countLine(3855, false)).toBe('3,855 organizations');
    expect(countLine(42, true)).toBe('42 organizations match');
    expect(countLine(1, false)).toBe('1 organization');
  });
});

describe('searchDirectory', () => {
  it('passes the filters and the city option straight to one searchOrganizations call', async () => {
    const page = { items: [], total: 0, page: 2, perPage: 12 };
    const searchOrganizations = vi.fn<DataSource['searchOrganizations']>(async () => page);
    const source = { searchOrganizations } as unknown as DataSource;

    const result = await searchDirectory(
      source,
      {
        ...EMPTY_FILTERS,
        q: 'food',
        causes: ['basic_needs', 'youth'],
        city: 'Unincorporated Ventura County',
        verified: true,
        size: 'small',
        page: 2,
      },
      12,
    );
    expect(result).toBe(page);
    expect(searchOrganizations).toHaveBeenCalledTimes(1);
    expect(searchOrganizations).toHaveBeenCalledWith({
      q: 'food',
      causes: ['basic_needs', 'youth'],
      city: 'Unincorporated Ventura County',
      verifiedOnly: true,
      size: 'small',
      page: 2,
      perPage: 12,
    });

    await searchDirectory(source, EMPTY_FILTERS);
    expect(searchOrganizations).toHaveBeenLastCalledWith({
      q: null,
      causes: [],
      city: null,
      verifiedOnly: false,
      size: null,
      page: 1,
      perPage: 24,
    });
  });

  it('pages a city that covers several places in the data layer order', async () => {
    const first = await searchDirectory(data, { ...EMPTY_FILTERS, city: 'Ojai' }, 1);
    expect(first.total).toBe(2);
    expect(first.items.map((org) => org.name)).toEqual(['Ojai Valley Food Pantry']);
    const second = await searchDirectory(data, { ...EMPTY_FILTERS, city: 'Ojai', page: 2 }, 1);
    expect(second.total).toBe(2);
    expect(second.items.map((org) => org.name)).toEqual(['Ojai Youth Choir']);
  });
});

describe('/directory/[slug]', () => {
  it('renders a verified, Featured profile with its metadata, links, news and verification date', async () => {
    const { container } = render(await profile('harbor-arts-foundation-ventura'));
    expect(
      screen.getByRole('heading', { level: 1, name: 'Harbor Arts Foundation' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByText('Verified')).toHaveClass('vcn-tag-kelp');
    expect(screen.getByText('Featured')).toHaveClass('vcn-tag-gold');
    expect(screen.getByText('Featured member')).toHaveClass('t-body-sm');
    const header = screen.getByRole('heading', { level: 1 }).closest('section') as HTMLElement;
    expect(within(header).getByText('Arts and culture')).toHaveClass('vcn-tag');
    expect(screen.getByText('Revenue $1M to $5M')).toBeInTheDocument();
    expect(screen.getByText('Founded 1990')).toBeInTheDocument();
    expect(screen.getByText('99-0000001')).toHaveClass('t-code');
    expect(
      screen.getByText('Source: IRS Exempt Organizations Business Master File, October 2026.'),
    ).toHaveClass('t-caption');

    expect(screen.getByText('Music lessons for every kid in Ventura.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Programs' })).toBeInTheDocument();

    const website = screen.getByRole('link', { name: /harborarts\.example\.org/ });
    expect(website).toHaveAttribute('href', 'https://harborarts.example.org/');
    expect(website).toHaveAttribute('target', '_blank');
    expect(website).toHaveAttribute('rel', 'noopener');
    expect(website).toHaveClass('vcn-btn-quiet');
    expect(website).toHaveAccessibleName('harborarts.example.org (website, opens in a new tab)');
    const donate = screen.getByRole('link', { name: /^Donate/ });
    expect(donate).toHaveAttribute('href', 'https://harborarts.example.org/give');
    expect(donate).toHaveAttribute('target', '_blank');
    expect(donate).toHaveAttribute('rel', 'noopener');
    expect(donate).toHaveClass('vcn-btn-secondary');
    expect(donate).toHaveAccessibleName('Donate to Harbor Arts Foundation (opens in a new tab)');
    expect(container.querySelector('form')).toBeNull();

    expect(
      screen.getByRole('heading', { level: 2, name: 'News from Harbor Arts Foundation' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /Harbor Arts announces its spring concert/ }),
    ).toHaveAttribute('href', '/news/harbor-arts-spring-concert-2026-10-12');

    expect(screen.getByText('Verified by the organization on October 20, 2026')).toHaveClass(
      't-body-strong',
    );
    // No button on the profile sits inside running text, where .vcn-prose a would restyle it.
    expect(container.querySelectorAll('.vcn-prose .vcn-btn')).toHaveLength(0);
    expect(screen.queryByRole('heading', { name: 'Is this your organization?' })).toBeNull();
    expect(container.querySelector('img')).toBeNull();
  });

  it('offers the claim panel on a profile verified without a claimant, such as a founding partner', async () => {
    const row = await data.getOrganizationBySlug('harbor-arts-foundation-ventura');
    const seeded = { ...row, claimed_by: null, verified_at: null } as Organization;
    const spy = vi.spyOn(data, 'getOrganizationBySlug').mockResolvedValue(seeded);
    try {
      render(await profile('harbor-arts-foundation-ventura'));
      expect(screen.getByText('Verified')).toHaveClass('vcn-tag-kelp');
      expect(screen.getByText('Featured member')).toBeInTheDocument();
      expect(screen.queryByText(/^Verified by the organization/)).toBeNull();
      const panel = screen.getByRole('region', { name: 'Is this your organization?' });
      expect(within(panel).getByRole('link', { name: 'Claim this profile' })).toHaveAttribute(
        'href',
        '/claim/harbor-arts-foundation-ventura',
      );
    } finally {
      spy.mockRestore();
    }
  });

  it('writes Organization JSON-LD with the address, the EIN and the profile URL', async () => {
    const { container } = render(await profile('harbor-arts-foundation-ventura'));
    const script = container.querySelector('script[type="application/ld+json"]');
    expect(script).not.toBeNull();
    expect(JSON.parse(script?.textContent ?? '')).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Organization',
      '@id': `${origin}/directory/harbor-arts-foundation-ventura`,
      name: 'Harbor Arts Foundation',
      url: 'https://harborarts.example.org/',
      address: {
        '@type': 'PostalAddress',
        streetAddress: '100 Harbor Blvd',
        addressLocality: 'Ventura',
        addressRegion: 'CA',
        postalCode: '93001-0001',
        addressCountry: 'US',
      },
      taxID: '99-0000001',
      identifier: `${origin}/directory/harbor-arts-foundation-ventura`,
    });
  });

  it('escapes the JSON-LD so a name cannot close the script element', async () => {
    const { container } = render(await profile('conejo-cats-script-newbury-park'));
    const scripts = container.querySelectorAll('script');
    expect(scripts).toHaveLength(1);
    const text = scripts[0].innerHTML;
    expect(text).not.toContain('</script>');
    expect(text).not.toContain('<');
    expect(JSON.parse(text).name).toBe('Conejo Cats </script><script>alert(1)</script>');
    expect(
      screen.getByText(
        'Source: IRS Exempt Organizations Business Master File, October 2026. Revenue: ProPublica Nonprofit Explorer, return for the tax period ending June 2024.',
      ),
    ).toBeInTheDocument();
  });

  it('shows the Not a charity notice and the claim panel on an unclaimed 501(c)(4)', async () => {
    render(await profile('oxnard-neighbors-league-oxnard'));
    const notice = screen.getByRole('status');
    expect(notice).toHaveClass('vcn-notice-gold');
    expect(notice).toHaveTextContent('Not a charity. A 501(c)(4) social welfare organization.');
    expect(screen.getByText('Revenue unknown')).toBeInTheDocument();
    expect(screen.queryByText(/^Founded/)).toBeNull();
    expect(screen.getByText('This organization has not added a mission yet.')).toHaveClass(
      'text-ink-muted',
    );
    expect(screen.queryByText('Verified')).toBeNull();
    expect(screen.queryByText('Featured member')).toBeNull();
    expect(screen.queryByRole('link', { name: /^Donate/ })).toBeNull();
    expect(screen.queryByRole('heading', { name: /^News from/ })).toBeNull();

    const panel = screen.getByRole('region', { name: 'Is this your organization?' });
    expect(panel).toHaveClass('bg-surface-sunken');
    expect(
      within(panel).getByText('Claim this profile to update it, post news and join the coalition.'),
    ).toBeInTheDocument();
    const claim = within(panel).getByRole('link', { name: 'Claim this profile' });
    expect(claim).toHaveAttribute('href', '/claim/oxnard-neighbors-league-oxnard');
    expect(claim).toHaveClass('vcn-btn-primary');
    // .vcn-prose a (link color, underline) outranks .vcn-btn-primary in the components layer and
    // would turn the label pacific on navy (2.42:1), so the button sits outside every prose block.
    expect(claim.closest('.vcn-prose')).toBeNull();
    expect(panel).not.toHaveClass('vcn-prose');
    expect(panel).toHaveClass('max-w-(--prose-max)');
    expect(
      within(panel).getByText('Claim this profile to update it, post news and join the coalition.'),
    ).toHaveClass('vcn-prose');
    expect(screen.queryByText(/^Verified by the organization/)).toBeNull();
  });

  it('returns 404 for a missing or hidden organization', async () => {
    await expect(profile('no-such-organization')).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(profile('closed-shelter-ventura')).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(
      profileMetadata({ params: Promise.resolve({ slug: 'closed-shelter-ventura' }) }),
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('titles the profile with its name and describes it with the mission or its city', async () => {
    const withMission = await profileMetadata({
      params: Promise.resolve({ slug: 'harbor-arts-foundation-ventura' }),
    });
    expect(withMission.title).toBe('Harbor Arts Foundation');
    expect(withMission.description).toBe('Music lessons for every kid in Ventura.');
    expect(withMission.openGraph).toMatchObject({
      title: 'Harbor Arts Foundation',
      url: '/directory/harbor-arts-foundation-ventura',
    });
    // Next attaches ./opengraph-image.tsx (the name on navy) only while this segment's openGraph has
    // no images key; with one, a shared profile would carry no image at all, or the wrong one.
    expect(withMission.openGraph).not.toHaveProperty('images');
    expect(withMission).not.toHaveProperty('twitter');
    const withoutMission = await profileMetadata({
      params: Promise.resolve({ slug: 'oxnard-neighbors-league-oxnard' }),
    });
    expect(withoutMission.description).toBe('Oxnard Neighbors League, a nonprofit in Oxnard.');
  });

  describe('filed text and found Donate links', () => {
    const CAPTION = 'Source: IRS Form 990, tax year 2024, as filed by this organization.';
    const DONATE_NOTE =
      "We found this Donate link on the organization's website. It opens harborarts.example.org.";

    /** The Harbor Arts profile with the import's columns set on its row. */
    async function filedProfile(columns: Partial<Organization>) {
      const row = await data.getOrganizationBySlug('harbor-arts-foundation-ventura');
      const spy = vi
        .spyOn(data, 'getOrganizationBySlug')
        .mockResolvedValue({ ...row, ...columns } as Organization);
      try {
        return render(await profile('harbor-arts-foundation-ventura'));
      } finally {
        spy.mockRestore();
      }
    }

    it('shows neither line on a database without the source columns', async () => {
      render(await profile('harbor-arts-foundation-ventura'));
      expect(screen.getByRole('link', { name: /^Donate/ })).toBeInTheDocument();
      expect(screen.queryByText(/as filed by this organization/)).toBeNull();
      expect(screen.queryByText(/We found this Donate link/)).toBeNull();
    });

    it('names the filing in a caption under the text, with the classes the other caption uses', async () => {
      const { container } = await filedProfile({
        mission_source: 'Form 990, tax year 2024',
        description_source: 'Form 990, tax year 2024',
      });
      const caption = screen.getByText(CAPTION);
      expect(caption.tagName).toBe('P');
      expect(caption.className).toBe('t-caption text-ink-muted');
      expect(caption.className).toBe(
        screen.getByText(/^Source: IRS Exempt Organizations/).className,
      );
      // After the text it describes, inside the prose width, before the buttons.
      const about = screen.getByRole('region', { name: 'About' });
      expect(about).toContainElement(caption);
      expect(caption.closest('.vcn-prose')).not.toBeNull();
      const programs = screen.getByRole('heading', { level: 3, name: 'Programs' });
      expect(programs.compareDocumentPosition(caption)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(caption.compareDocumentPosition(screen.getByRole('link', { name: /^Donate/ }))).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      expect(container.querySelectorAll('.vcn-prose .vcn-btn')).toHaveLength(0);
    });

    it('names both filings when the mission and description come from different returns', async () => {
      await filedProfile({
        mission_source: 'Form 990, tax year 2024',
        description_source: 'Form 990-EZ, tax year 2022',
      });
      expect(
        screen.getByText(
          'Source: IRS Form 990, tax year 2024, and IRS Form 990-EZ, tax year 2022, as filed by this organization.',
        ),
      ).toHaveClass('t-caption', 'text-ink-muted');
    });

    it('shows the caption from one source alone, and nothing with no text to source', async () => {
      await filedProfile({
        description: null,
        mission_source: 'Form 990-EZ, tax year 2023',
        description_source: null,
      });
      expect(
        screen.getByText('Source: IRS Form 990-EZ, tax year 2023, as filed by this organization.'),
      ).toBeInTheDocument();
      cleanup();

      await filedProfile({
        mission: '   ',
        description: null,
        mission_source: 'Form 990, tax year 2024',
        description_source: 'Form 990, tax year 2024',
      });
      expect(
        screen.getByText('This organization has not added a mission yet.'),
      ).toBeInTheDocument();
      expect(screen.queryByText(/as filed by this organization/)).toBeNull();
    });

    it('names the text the line covers when a person has edited the other one', async () => {
      await filedProfile({
        mission: 'Our own new words about what we do.',
        mission_source: null,
        description_source: 'Form 990, tax year 2024',
      });
      expect(
        screen.getByText(
          'Source for the description: IRS Form 990, tax year 2024, as filed by this organization.',
        ),
      ).toHaveClass('t-caption', 'text-ink-muted');
      expect(screen.queryByText(CAPTION)).toBeNull();
      cleanup();

      await filedProfile({
        description: 'Our own new words about our programs.',
        mission_source: 'Form 990, tax year 2024',
        description_source: null,
      });
      expect(
        screen.getByText(
          'Source for the mission: IRS Form 990, tax year 2024, as filed by this organization.',
        ),
      ).toHaveClass('t-caption', 'text-ink-muted');
      expect(screen.queryByText(CAPTION)).toBeNull();
    });

    it('puts the Donate note under the buttons, as plain text, only when the import found the link', async () => {
      await filedProfile({ donate_url_source: 'https://harborarts.example.org/support' });
      const note = screen.getByText(DONATE_NOTE);
      expect(note.tagName).toBe('P');
      expect(note).toHaveClass('t-caption', 'text-ink-muted');
      expect(note.children).toHaveLength(0);
      expect(note.closest('a')).toBeNull();
      expect(screen.getByRole('region', { name: 'About' })).toContainElement(note);
      expect(screen.getByRole('link', { name: /^Donate/ }).compareDocumentPosition(note)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      cleanup();

      await filedProfile({ donate_url_source: null });
      expect(screen.getByRole('link', { name: /^Donate/ })).toBeInTheDocument();
      expect(screen.queryByText(/We found this Donate link/)).toBeNull();
    });

    it('shows no Donate note when the link is not one the page will show', async () => {
      await filedProfile({
        donate_url: 'javascript:alert(1)',
        donate_url_source: 'https://harborarts.example.org/',
      });
      expect(screen.queryByRole('link', { name: /^Donate/ })).toBeNull();
      expect(screen.queryByText(/We found this Donate link/)).toBeNull();
    });
  });
});

describe('profile helpers', () => {
  it('links out only to web addresses', () => {
    expect(safeExternalUrl('https://example.org/give')).toBe('https://example.org/give');
    expect(safeExternalUrl('example.org')).toBe('https://example.org/');
    expect(safeExternalUrl('javascript:alert(1)')).toBeNull();
    expect(safeExternalUrl('mailto:info@example.org')).toBeNull();
    expect(safeExternalUrl('not a url')).toBeNull();
    expect(safeExternalUrl(null)).toBeNull();
  });

  describe('profileFilingCaption', () => {
    const texts = { mission: 'Feed families.', description: 'Programs.' };

    it('writes one source the way the design does when it covers all the text shown', () => {
      expect(
        profileFilingCaption({
          mission: 'Feed families.',
          description: null,
          mission_source: 'Form 990, tax year 2024',
        }),
      ).toBe('Source: IRS Form 990, tax year 2024, as filed by this organization.');
      for (const label of [
        'Form 990-EZ, tax year 2023',
        'Form 990-PF, tax year 2021',
        'Form 990-N, tax year 2025',
      ]) {
        expect(
          profileFilingCaption({
            mission: '  ',
            description: 'Programs.',
            description_source: label,
          }),
        ).toBe(`Source: IRS ${label}, as filed by this organization.`);
      }
    });

    it('names the mission or the description when the other text shown has no source', () => {
      expect(profileFilingCaption({ ...texts, mission_source: 'Form 990, tax year 2024' })).toBe(
        'Source for the mission: IRS Form 990, tax year 2024, as filed by this organization.',
      );
      expect(
        profileFilingCaption({ ...texts, description_source: 'Form 990-EZ, tax year 2023' }),
      ).toBe(
        'Source for the description: IRS Form 990-EZ, tax year 2023, as filed by this organization.',
      );
      // A blank source column is no source, so the other text is still the only filed one.
      expect(
        profileFilingCaption({
          ...texts,
          mission_source: '  ',
          description_source: 'Form 990, tax year 2024',
        }),
      ).toBe(
        'Source for the description: IRS Form 990, tax year 2024, as filed by this organization.',
      );
    });

    it('names a shared source once, and two different sources in page order', () => {
      expect(
        profileFilingCaption({
          ...texts,
          mission_source: 'Form 990, tax year 2024',
          description_source: 'Form 990, tax year 2024',
        }),
      ).toBe('Source: IRS Form 990, tax year 2024, as filed by this organization.');
      expect(
        profileFilingCaption({
          ...texts,
          mission_source: 'Form 990-EZ, tax year 2022',
          description_source: 'Form 990, tax year 2024',
        }),
      ).toBe(
        'Source: IRS Form 990-EZ, tax year 2022, and IRS Form 990, tax year 2024, as filed by this organization.',
      );
    });

    it('is null with no source, and reads missing and blank columns as no source', () => {
      expect(profileFilingCaption(texts)).toBeNull();
      expect(
        profileFilingCaption({ ...texts, mission_source: null, description_source: null }),
      ).toBeNull();
      expect(
        profileFilingCaption({ ...texts, mission_source: '  ', description_source: '' }),
      ).toBeNull();
    });

    it('counts a source only beside text the page shows', () => {
      const both = {
        mission_source: 'Form 990, tax year 2024',
        description_source: 'Form 990-EZ, tax year 2022',
      };
      expect(profileFilingCaption({ mission: null, description: null, ...both })).toBeNull();
      expect(profileFilingCaption({ mission: ' ', description: '\n', ...both })).toBeNull();
      expect(profileFilingCaption({ mission: 'Feed families.', description: null, ...both })).toBe(
        'Source: IRS Form 990, tax year 2024, as filed by this organization.',
      );
      expect(profileFilingCaption({ mission: null, description: 'Programs.', ...both })).toBe(
        'Source: IRS Form 990-EZ, tax year 2022, as filed by this organization.',
      );
    });
  });

  describe('profileDonateNote', () => {
    const SOURCE = 'https://example.org/';
    const opening = (donate_url: string | null) =>
      profileDonateNote({ donate_url, donate_url_source: SOURCE });
    const OPENS = "We found this Donate link on the organization's website. It opens";

    it('names the host, the way the link text of a website is written', () => {
      expect(opening('https://www.paypal.com/donate/?hosted_button_id=ABC123')).toBe(
        `${OPENS} www.paypal.com.`,
      );
      expect(opening('https://harborarts.example.org/give')).toBe(
        `${OPENS} harborarts.example.org.`,
      );
      expect(opening('http://givebutter.com/harbor#top')).toBe(`${OPENS} givebutter.com.`);
      expect(opening('HTTPS://EXAMPLE.ORG:8443/Give')).toBe(`${OPENS} example.org:8443.`);
    });

    it('names where a link really goes, never what the address claims', () => {
      expect(opening('https://paypal.com@elsewhere.example/donate')).toBe(
        `${OPENS} elsewhere.example.`,
      );
    });

    it('carries no path, query or markup into the line', () => {
      expect(opening('https://example.org/<b>give</b>?a=<script>&b="x"')).toBe(
        `${OPENS} example.org.`,
      );
    });

    it('is null without a source, or without a link the page will show', () => {
      const donate_url = 'https://example.org/give';
      expect(profileDonateNote({ donate_url })).toBeNull();
      expect(profileDonateNote({ donate_url, donate_url_source: null })).toBeNull();
      expect(profileDonateNote({ donate_url, donate_url_source: '  ' })).toBeNull();
      expect(opening(null)).toBeNull();
      expect(opening('javascript:alert(1)')).toBeNull();
      expect(opening('not a url')).toBeNull();
    });
  });

  it('builds the public logo URL only when Supabase is configured', () => {
    const supabaseUrl = 'https://project.supabase.co';
    expect(logoUrl('abc/logo.png', { supabaseUrl: `${supabaseUrl}/` })).toBe(
      'https://project.supabase.co/storage/v1/object/public/logos/abc/logo.png',
    );
    expect(logoUrl('logos/abc/my logo.png', { supabaseUrl })).toBe(
      'https://project.supabase.co/storage/v1/object/public/logos/abc/my%20logo.png',
    );
    expect(logoUrl('abc/logo.png', { supabaseUrl: '' })).toBeNull();
    expect(logoUrl(null, { supabaseUrl })).toBeNull();
    expect(logoUrl('https://elsewhere.example/logo.png', { supabaseUrl })).toBeNull();
  });

  it('versions the logo URL with updated_at so a replaced logo at the same path shows at once', () => {
    // A same-type replacement overwrites <org id>/logo.<ext> with an hour's cache, as the dashboard
    // knows: its preview adds ?v=updated_at too.
    const supabaseUrl = 'https://project.supabase.co';
    expect(logoUrl('abc/logo.png', { supabaseUrl, version: '2026-10-21T00:00:00+00:00' })).toBe(
      'https://project.supabase.co/storage/v1/object/public/logos/abc/logo.png?v=2026-10-21T00%3A00%3A00%2B00%3A00',
    );
    expect(logoUrl('abc/logo.png', { supabaseUrl, version: '  ' })).toBe(
      'https://project.supabase.co/storage/v1/object/public/logos/abc/logo.png',
    );
    expect(logoUrl('abc/logo.png', { supabaseUrl, version: null })).toBe(
      'https://project.supabase.co/storage/v1/object/public/logos/abc/logo.png',
    );
    expect(logoUrl(null, { supabaseUrl, version: '2026-10-21T00:00:00Z' })).toBeNull();
  });

  it('shows an uploaded logo with its alt text when the URL can be built', async () => {
    const original = process.env.NEXT_PUBLIC_SUPABASE_URL;
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co';
    try {
      const row = await data.getOrganizationBySlug('ojai-youth-choir-ojai');
      const withLogo = { ...row, logo_path: 'org-id/logo.png' } as Organization;
      const spy = vi.spyOn(data, 'getOrganizationBySlug').mockResolvedValue(withLogo);
      render(await profile('ojai-youth-choir-ojai'));
      expect(screen.getByRole('img', { name: 'Ojai Youth Choir logo' })).toHaveAttribute(
        'src',
        `https://project.supabase.co/storage/v1/object/public/logos/org-id/logo.png?v=${encodeURIComponent(withLogo.updated_at)}`,
      );
      spy.mockRestore();
    } finally {
      if (original === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      else process.env.NEXT_PUBLIC_SUPABASE_URL = original;
    }
  });

  it('serializes JSON-LD without a raw angle bracket', () => {
    const json = serializeJsonLd({ name: '<b>&</b>' });
    expect(json).toBe('{"name":"\\u003cb\\u003e\\u0026\\u003c/b\\u003e"}');
    expect(JSON.parse(json)).toEqual({ name: '<b>&</b>' });
  });

  it('leaves the url out of the JSON-LD when there is no website', async () => {
    const row = await data.getOrganizationBySlug('ojai-youth-choir-ojai');
    const jsonLd = organizationJsonLd(row as Organization, 'https://vcnonprofits.org');
    expect(jsonLd.url).toBeUndefined();
    expect(jsonLd.identifier).toBe('https://vcnonprofits.org/directory/ojai-youth-choir-ojai');
  });

  it('trims a long mission for the description and reads a tax period', async () => {
    const row = (await data.getOrganizationBySlug('ojai-youth-choir-ojai')) as Organization;
    const long = profileDescription({ ...row, mission: 'word '.repeat(60) });
    expect(long.length).toBeLessThanOrEqual(160);
    expect(long.endsWith('…')).toBe(true);
    expect(taxPeriodLabel('202406')).toBe('June 2024');
    expect(taxPeriodLabel('2024')).toBeNull();
  });
});

describe('sitemap and robots', () => {
  /** The six static routes, in the order the sitemap lists them first. */
  const STATIC_URLS = ['', '/match', '/directory', '/news', '/join', '/about'].map(
    (route) => `${origin}${route}`,
  );

  /** A FixtureDataSource over the shared rows plus `seed`, for the rules the data layer applies. */
  async function fixtureWith(seed: {
    news?: Record<string, unknown>[];
    policyPositions?: Record<string, unknown>[];
  }) {
    const { FixtureDataSource } = await import('@/lib/data/fixtures');
    return new FixtureDataSource({
      organizations: rows.organizations as unknown as Organization[],
      news: [...rows.news, ...(seed.news ?? [])] as unknown as NewsFixtureRow[],
      policyPositions: [
        ...rows.policyPositions,
        ...(seed.policyPositions ?? []),
      ] as unknown as PolicyPosition[],
      signOns: [],
      settings: {},
      stats: rows.stats,
      now: () => new Date('2026-10-28T12:00:00Z'),
      log: { warn: () => {} },
    });
  }

  function newsRow(seed: Record<string, unknown> & { id: string; slug: string }) {
    return {
      ...rows.news[0],
      headline: `Story ${seed.slug}`,
      excerpt: null,
      body: 'A story for the sitemap tests.',
      ...seed,
    };
  }

  function positionRow(seed: Record<string, unknown> & { id: string; slug: string }) {
    return { ...rows.policyPositions[0], title: `Position ${seed.slug}`, ...seed };
  }

  it('lists the static routes and every public profile with its updated_at', async () => {
    const entries = await sitemap();
    const urls = entries.map((entry) => entry.url);
    expect(urls.slice(0, STATIC_URLS.length)).toEqual(STATIC_URLS);
    expect(urls).toContain(`${origin}/directory/harbor-arts-foundation-ventura`);
    expect(urls).not.toContain(`${origin}/directory/closed-shelter-ventura`);
    expect(urls.filter((url) => url.includes('/directory/'))).toHaveLength(7);
    const harbor = entries.find((entry) => entry.url.endsWith('/harbor-arts-foundation-ventura'));
    expect(harbor?.lastModified).toEqual(new Date('2026-10-21T00:00:00Z'));
    const piru = entries.find((entry) => entry.url.endsWith('/piru-river-park-alliance-piru'));
    expect(piru?.lastModified).toEqual(new Date('2026-10-02T00:00:00Z'));
    const index = entries.find((entry) => entry.url === `${origin}/directory`);
    expect(index?.lastModified).toEqual(new Date('2026-10-21T00:00:00Z'));
  });

  it('lists member stories and published positions, never a draft', async () => {
    const entries = await sitemap();
    const story = entries.find((entry) =>
      entry.url.endsWith('/news/harbor-arts-spring-concert-2026-10-12'),
    );
    expect(story).toEqual({
      url: `${origin}/news/harbor-arts-spring-concert-2026-10-12`,
      lastModified: new Date('2026-10-12T16:00:00Z'),
    });
    const urls = entries.map((entry) => entry.url);
    expect(urls).toContain(`${origin}/about/policy/keep-the-parks-open`);
    expect(urls).not.toContain(`${origin}/about/policy/a-draft-position`);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it('leaves out RSS items, drafts, moderated stories, hidden profiles and archived positions', async () => {
    const source = await fixtureWith({
      news: [
        newsRow({
          id: '0f0f0f0f-0000-4000-8000-000000000011',
          slug: 'coalition-announcement-2026-10-14',
          org_slug: null,
          source: 'coalition',
          category: 'Coalition',
          featured: true,
          updated_at: '2026-10-14T16:00:00Z',
        }),
        newsRow({
          id: '0f0f0f0f-0000-4000-8000-000000000012',
          slug: 'imported-from-the-feed-2026-10-15-abcd1234',
          source: 'rss',
          external: true,
          url: 'https://harborarts.example.org/news/1',
          rss_guid: 'harbor-1',
        }),
        newsRow({
          id: '0f0f0f0f-0000-4000-8000-000000000013',
          slug: 'a-draft-story',
          status: 'draft',
        }),
        newsRow({
          id: '0f0f0f0f-0000-4000-8000-000000000014',
          slug: 'hidden-by-an-admin',
          moderated: true,
        }),
        newsRow({
          id: '0f0f0f0f-0000-4000-8000-000000000015',
          slug: 'from-a-closed-shelter',
          org_slug: 'closed-shelter-ventura',
        }),
      ],
      policyPositions: [
        positionRow({
          id: '0e0e0e0e-0000-4000-8000-000000000011',
          slug: 'an-adopted-position',
          status: 'adopted',
          updated_at: '2026-10-07T00:00:00Z',
        }),
        positionRow({
          id: '0e0e0e0e-0000-4000-8000-000000000012',
          slug: 'an-archived-position',
          status: 'archived',
        }),
      ],
    });
    const records = vi
      .spyOn(data, 'listSitemapRecords')
      .mockImplementation(() => source.listSitemapRecords());
    try {
      const urls = (await sitemap()).map((entry) => entry.url);
      expect(records).toHaveBeenCalledTimes(1);
      expect(urls.filter((url) => url.includes('/news/')).sort()).toEqual([
        `${origin}/news/coalition-announcement-2026-10-14`,
        `${origin}/news/harbor-arts-spring-concert-2026-10-12`,
      ]);
      expect(urls.filter((url) => url.includes('/about/policy/')).sort()).toEqual([
        `${origin}/about/policy/an-adopted-position`,
        `${origin}/about/policy/keep-the-parks-open`,
      ]);
      expect(urls).not.toContain(`${origin}/directory/closed-shelter-ventura`);
    } finally {
      records.mockRestore();
    }
  });

  it('lists no noindex page: legal drafts, the styleguide, sign-in, results and member areas', async () => {
    const urls = (await sitemap()).map((entry) => entry.url);
    const statics = urls.filter((url) => !/\/(directory|news|about\/policy)\//.test(url));
    expect(statics).toEqual(STATIC_URLS);
    for (const path of ['/privacy', '/terms', '/styleguide', '/login', '/claim', '/dashboard']) {
      expect(urls.some((url) => url.startsWith(`${origin}${path}`))).toBe(false);
    }
    expect(urls.some((url) => url.includes('/match/results'))).toBe(false);
    expect(urls.some((url) => url.includes('/join/'))).toBe(false);
  });

  it('caches the sitemap for an hour once its reads leave cookies alone', () => {
    expect(sitemapRevalidate).toBe(3600);
  });

  it('reads every record through one listSitemapRecords call and no paged read', async () => {
    // 12,500 stories: past the newest 12,000 the old paged News fallback could reach.
    const records: SitemapRecords = {
      organizations: [
        { slug: 'harbor-arts-foundation-ventura', updated_at: '2026-10-21T00:00:00Z' },
        { slug: 'harbor-arts-foundation-ventura', updated_at: '2026-10-21T00:00:00Z' },
        { slug: 'piru-river-park-alliance-piru', updated_at: null },
        { slug: '', updated_at: null },
      ],
      stories: Array.from({ length: 12_500 }, (_, index) => ({
        slug: `member-story-${index}`,
        updated_at: '2026-10-12T16:00:00Z',
      })),
      positions: [{ slug: 'keep-the-parks-open', updated_at: '2026-10-05T00:00:00Z' }],
    };
    const read = vi.spyOn(data, 'listSitemapRecords').mockResolvedValue(records);
    const search = vi.spyOn(data, 'searchOrganizations');
    const news = vi.spyOn(data, 'listNews');
    const positions = vi.spyOn(data, 'listPolicyPositions');
    const lookup = vi.spyOn(data, 'getOrganizationBySlug');
    try {
      const entries = await sitemap();
      expect(read).toHaveBeenCalledTimes(1);
      for (const paged of [search, news, positions, lookup]) expect(paged).not.toHaveBeenCalled();
      const urls = entries.map((entry) => entry.url);
      expect(urls.filter((url) => url.includes('/directory/'))).toEqual([
        `${origin}/directory/harbor-arts-foundation-ventura`,
        `${origin}/directory/piru-river-park-alliance-piru`,
      ]);
      expect(urls.filter((url) => url.includes('/news/'))).toHaveLength(12_500);
      expect(urls).toContain(`${origin}/news/member-story-12499`);
      expect(urls).toContain(`${origin}/about/policy/keep-the-parks-open`);
      const piru = entries.find((entry) => entry.url.endsWith('/piru-river-park-alliance-piru'));
      expect(piru).toEqual({ url: `${origin}/directory/piru-river-park-alliance-piru` });
      const index = entries.find((entry) => entry.url === `${origin}/directory`);
      expect(index?.lastModified).toEqual(new Date('2026-10-21T00:00:00Z'));
    } finally {
      for (const spy of [read, search, news, positions, lookup]) spy.mockRestore();
    }
  });

  it('lists only the static routes, undated, when there are no records', async () => {
    const read = vi
      .spyOn(data, 'listSitemapRecords')
      .mockResolvedValue({ organizations: [], stories: [], positions: [] });
    try {
      expect(await sitemap()).toEqual(STATIC_URLS.map((url) => ({ url })));
    } finally {
      read.mockRestore();
    }
  });

  it('takes lastModified from updated_at, leaves a bad date out and encodes the slug', () => {
    expect(
      recordEntries(
        [
          { slug: 'dated', updated_at: '2026-10-09T00:00:00Z' },
          { slug: 'undated', updated_at: 'not a date' },
          { slug: 'blank-date', updated_at: '  ' },
          { slug: 'dated', updated_at: '2026-10-10T00:00:00Z' },
          { slug: '', updated_at: '2026-10-11T00:00:00Z' },
          { slug: 'a b/c', updated_at: null },
        ],
        'https://vcn.example/',
        '/directory',
      ),
    ).toEqual([
      {
        url: 'https://vcn.example/directory/dated',
        lastModified: new Date('2026-10-09T00:00:00Z'),
      },
      { url: 'https://vcn.example/directory/undated' },
      { url: 'https://vcn.example/directory/blank-date' },
      { url: 'https://vcn.example/directory/a%20b%2Fc' },
    ]);
  });

  it('dates the Directory index from the newest profile entry', () => {
    expect(
      newestModified([
        { url: 'a', lastModified: new Date('2026-10-02T00:00:00Z') },
        { url: 'b', lastModified: '2026-10-21T00:00:00Z' },
        { url: 'c', lastModified: 'not a date' },
        { url: 'd' },
      ]),
    ).toEqual(new Date('2026-10-21T00:00:00Z'));
    expect(newestModified([{ url: 'a' }])).toBeUndefined();
    expect(newestModified([])).toBeUndefined();
  });

  it('keeps private and signed-in areas out of search and points at the sitemap', () => {
    const result = robots();
    expect(result.rules).toEqual({
      userAgent: '*',
      allow: '/',
      disallow: ['/admin', '/dashboard', '/api', '/styleguide', '/match/results'],
    });
    expect(result.sitemap).toBe(`${origin}/sitemap.xml`);
  });
});

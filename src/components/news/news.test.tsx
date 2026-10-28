/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/news',
}));

import {
  NO_NEWS_FILTERS,
  NewsFilters,
  NewsList,
  hasNewsFilters,
  newsEmptyState,
  newsHref,
  newsSourceName,
  parseNewsCategory,
  parseNewsCity,
  parseNewsPage,
  parseNewsSearchParams,
} from '@/components/news';
import { makeNewsItem } from '@/lib/data/test-helpers';

afterEach(cleanup);
beforeEach(() => push.mockReset());

describe('news filter URL state', () => {
  it('reads category, city, coalition only and page, ignoring what it does not know', () => {
    expect(
      parseNewsSearchParams({
        category: 'arts and culture',
        city: 'port hueneme',
        coalition: '1',
        page: '3',
      }),
    ).toEqual({ category: 'Arts and culture', city: 'Port Hueneme', coalitionOnly: true, page: 3 });
    expect(parseNewsSearchParams({ category: 'Sports', city: 'Malibu', page: '-2' })).toEqual({
      ...NO_NEWS_FILTERS,
      page: 1,
    });
    expect(parseNewsSearchParams(new URLSearchParams('category=Coalition&coalition=true'))).toEqual(
      { category: 'Coalition', city: null, coalitionOnly: true, page: 1 },
    );
    expect(parseNewsSearchParams({ category: ['Health', 'Animals'] }).category).toBe('Health');
    expect(parseNewsSearchParams(undefined)).toEqual({ ...NO_NEWS_FILTERS, page: 1 });
  });

  it('accepts a cause area key for a category and the unincorporated county for a city', () => {
    expect(parseNewsCategory('basic_needs')).toBe('Food, housing and crisis');
    expect(parseNewsCategory('COALITION')).toBe('Coalition');
    expect(parseNewsCategory('')).toBeNull();
    expect(parseNewsCity('Unincorporated Ventura County')).toBe('Unincorporated Ventura County');
    expect(parseNewsCity('Newbury Park')).toBeNull();
  });

  it('treats a malformed page as page 1', () => {
    expect(parseNewsPage('2')).toBe(2);
    expect(parseNewsPage('0')).toBe(1);
    expect(parseNewsPage('1e3')).toBe(1);
    expect(parseNewsPage('99999999')).toBe(1);
    expect(parseNewsPage(null)).toBe(1);
  });

  it('writes stable links: plain /news when unfiltered, page left out on page 1', () => {
    expect(newsHref(NO_NEWS_FILTERS)).toBe('/news');
    expect(newsHref(NO_NEWS_FILTERS, 1)).toBe('/news');
    expect(newsHref(NO_NEWS_FILTERS, 4)).toBe('/news?page=4');
    expect(
      newsHref(
        { category: 'Food, housing and crisis', city: 'Simi Valley', coalitionOnly: true },
        2,
      ),
    ).toBe('/news?category=Food%2C+housing+and+crisis&city=Simi+Valley&coalition=1&page=2');
    expect(hasNewsFilters(NO_NEWS_FILTERS)).toBe(false);
    expect(hasNewsFilters({ ...NO_NEWS_FILTERS, coalitionOnly: true })).toBe(true);
  });
});

describe('newsEmptyState', () => {
  it('links back to the first page, keeping the filters, when the page is past the end', () => {
    expect(newsEmptyState({ ...NO_NEWS_FILTERS, city: 'Ojai' }, 4)).toEqual({
      title: 'No stories on this page',
      body: 'This page is past the end of the feed.',
      action: { label: 'Go to the first page', href: '/news?city=Ojai' },
    });
  });

  it('has nothing to clear on an unfiltered feed', () => {
    expect(newsEmptyState(NO_NEWS_FILTERS, 1)).toEqual({
      title: 'No stories yet',
      body: 'Stories from member organizations and the coalition appear here as they are published.',
    });
  });

  it('names the filters to change and offers to clear them', () => {
    const body = (filters: Partial<typeof NO_NEWS_FILTERS>) =>
      newsEmptyState({ ...NO_NEWS_FILTERS, ...filters }, 1).body;
    expect(body({ category: 'Health' })).toBe('Try another category.');
    expect(body({ city: 'Ojai' })).toBe('Try another city.');
    expect(body({ category: 'Health', city: 'Ojai' })).toBe('Try another category or city.');
    expect(body({ city: 'Ojai', coalitionOnly: true })).toBe(
      'Try another city or turn off Coalition only.',
    );
    expect(body({ coalitionOnly: true })).toBe(
      'Turn off Coalition only to see stories from member organizations.',
    );
    expect(newsEmptyState({ ...NO_NEWS_FILTERS, category: 'Health' }, 1)).toMatchObject({
      title: 'No stories match',
      action: { label: 'Clear filters', href: '/news' },
    });
  });
});

describe('newsSourceName', () => {
  const org = { name: 'Startup Ventura', slug: 'startup-ventura-ventura', city_normalized: null };
  it('credits a coalition announcement to the coalition and a story to its organization', () => {
    expect(newsSourceName({ source: 'coalition', organization: null })).toBe(
      'Ventura County Nonprofits',
    );
    expect(newsSourceName({ source: 'member', organization: org })).toBe('Startup Ventura');
    expect(newsSourceName({ source: 'rss', organization: org })).toBe('Startup Ventura');
  });

  it('never credits a member or imported story with no organization to the coalition', () => {
    expect(newsSourceName({ source: 'member', organization: null })).toBeNull();
    expect(newsSourceName({ source: 'rss', organization: null })).toBeNull();
  });
});

describe('NewsFilters', () => {
  it('sets every filter chip as a vcn-tag on a plain vcn-chips row with no local hit area classes', () => {
    render(<NewsFilters filters={NO_NEWS_FILTERS} />);
    const chips = [
      screen.getByRole('button', { name: 'Health' }),
      screen.getByRole('button', { name: 'Coalition only' }),
    ];
    for (const chip of chips) {
      expect(chip).toHaveClass('vcn-tag');
      const row = chip.closest('.vcn-chips');
      expect(row).not.toBeNull();
      // ui.css owns the hit area now; no local extension classes are left on the row.
      expect(row?.className).toBe('vcn-chips');
    }
    expect(screen.getByRole('button', { name: 'Health' }).closest('ul')).toHaveClass('vcn-chips');
  });

  it('labels every control and marks the active filters', () => {
    render(<NewsFilters filters={{ category: 'Health', city: 'Ojai', coalitionOnly: false }} />);
    expect(screen.getByRole('group', { name: 'Category' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Health' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Health' })).toHaveClass('vcn-tag-pacific');
    expect(screen.getByRole('button', { name: 'Education' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.getByRole('button', { name: 'Coalition' })).toBeInTheDocument();
    expect(screen.getByLabelText('City')).toHaveValue('Ojai');
    expect(screen.getByRole('option', { name: 'All cities' })).toHaveValue('');
    expect(screen.getAllByRole('option')).toHaveLength(12);
    expect(screen.getByRole('button', { name: 'Coalition only' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('pushes a new URL for each choice and goes back to page 1', async () => {
    const user = userEvent.setup();
    render(<NewsFilters filters={{ category: 'Health', city: null, coalitionOnly: false }} />);

    await user.click(screen.getByRole('button', { name: 'Arts and culture' }));
    expect(push).toHaveBeenLastCalledWith('/news?category=Arts+and+culture', { scroll: false });

    await user.click(screen.getByRole('button', { name: 'Health' }));
    expect(push).toHaveBeenLastCalledWith('/news', { scroll: false });

    await user.selectOptions(screen.getByLabelText('City'), 'Santa Paula');
    expect(push).toHaveBeenLastCalledWith('/news?category=Health&city=Santa+Paula', {
      scroll: false,
    });

    await user.click(screen.getByRole('button', { name: 'Coalition only' }));
    expect(push).toHaveBeenLastCalledWith('/news?category=Health&coalition=1', { scroll: false });
  });

  it('clears the city with All cities', async () => {
    const user = userEvent.setup();
    render(<NewsFilters filters={{ category: null, city: 'Fillmore', coalitionOnly: true }} />);
    await user.selectOptions(screen.getByLabelText('City'), '');
    expect(push).toHaveBeenLastCalledWith('/news?coalition=1', { scroll: false });
  });
});

describe('NewsList', () => {
  it('renders the rows it is given in order and credits a coalition announcement to the coalition', () => {
    render(
      <NewsList
        items={[
          {
            ...makeNewsItem({
              id: '33333333-3333-4333-8333-333333333333',
              headline: 'A coalition announcement',
              slug: 'a-coalition-announcement',
              source: 'coalition',
            }),
            organization: null,
          },
          {
            ...makeNewsItem({
              id: '44444444-4444-4444-8444-444444444444',
              headline: 'An imported story',
              slug: 'an-imported-story-abcd1234',
              source: 'rss',
              external: true,
              url: 'https://startup.example.org/post',
            }),
            organization: {
              name: 'Startup Ventura',
              slug: 'startup-ventura-ventura',
              city_normalized: 'Ventura',
            },
          },
        ]}
      />,
    );
    const links = screen.getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/news/a-coalition-announcement',
      'https://startup.example.org/post',
    ]);
    expect(links[0]).toHaveTextContent('Ventura County Nonprofits');
    expect(links[1]).toHaveTextContent('Startup Ventura');
    expect(links[1]).toHaveAttribute('target', '_blank');
  });

  it('renders NewsItem rows in the news list column', () => {
    const { container } = render(
      <NewsList
        items={[
          {
            ...makeNewsItem({
              id: '11111111-1111-4111-8111-111111111111',
              headline: 'A member story',
              slug: 'a-member-story',
            }),
            organization: {
              name: 'Startup Ventura',
              slug: 'startup-ventura-ventura',
              city_normalized: 'Ventura',
            },
          },
        ]}
      />,
    );
    expect(container.firstElementChild).toHaveClass('vcn-news-list');
    expect(screen.getByRole('link', { name: /A member story/ })).toHaveAttribute(
      'href',
      '/news/a-member-story',
    );
  });
});

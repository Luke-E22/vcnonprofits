// The News feed query (SPEC 5.6) on top of data.listNews.
//
// The city filter offers the ten cities and Unincorporated Ventura County (CITY_OPTIONS), the list
// the Directory and Donor Match use. A story's city is its organization's city_normalized, which
// also holds postal place names (SPEC 7.2), and listNews filters on one city_normalized value. So a
// city option is first turned into the places it covers with the table Donor Match uses
// (MATCH_CITY_OF_PLACE): Thousand Oaks covers Newbury Park (Thousand Oaks) and Westlake Village,
// Ojai covers Ojai Valley, and Unincorporated Ventura County covers the unincorporated places. One
// place is one call with the data layer's own order and paging. Several places are read in full,
// merged and paged here, newest first, in the data layer's order.
//
// Stories whose organization the public cannot see are dropped (src/components/news/source.ts).

import { withVisibleSource } from '@/components/news/source';
import type { NewsFilters } from '@/components/news/filters';
import { CITIES, MATCH_CITY_OF_PLACE, type CityOption } from '@/data/cities';
import { compareNewsNewestFirst } from '@/lib/data/shared';
import {
  NEWS_MAX_PAGE_SIZE,
  NEWS_PAGE_SIZE,
  type DataSource,
  type NewsItemWithOrg,
  type Paged,
} from '@/lib/data/types';

/** A guard against a runaway read: no county place comes near this many pages of 60 stories. */
export const MAX_PAGES_PER_PLACE = 50;

/** The city_normalized values a city option covers: the city itself first, then its postal places. */
export function placesForNewsCity(city: CityOption): string[] {
  const own = (CITIES as readonly string[]).includes(city) ? [city] : [];
  const covered = Object.entries(MATCH_CITY_OF_PLACE)
    .filter(([, option]) => option === city)
    .map(([place]) => place);
  return [...own, ...covered];
}

type Query = Omit<NewsFilters, 'city'>;

function baseParams(filters: Query) {
  return { category: filters.category, coalitionOnly: filters.coalitionOnly };
}

/** Every published story from one place for the other filters, in the data layer's order. */
async function readPlace(
  source: DataSource,
  filters: Query,
  place: string,
): Promise<NewsItemWithOrg[]> {
  const params = { ...baseParams(filters), city: place, perPage: NEWS_MAX_PAGE_SIZE };
  const first = await source.listNews({ ...params, page: 1 });
  const pages = Math.min(Math.ceil(first.total / NEWS_MAX_PAGE_SIZE), MAX_PAGES_PER_PLACE);
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, pages - 1) }, (_, index) =>
      source.listNews({ ...params, page: index + 2 }),
    ),
  );
  return [first, ...rest].flatMap((result) => result.items);
}

/** One page of the News feed for the filters in the URL. */
export async function listNewsPage(
  source: DataSource,
  filters: NewsFilters,
  page: number,
  perPage: number = NEWS_PAGE_SIZE,
): Promise<Paged<NewsItemWithOrg>> {
  const places = filters.city ? placesForNewsCity(filters.city) : [];

  if (places.length <= 1) {
    const result = await source.listNews({
      ...baseParams(filters),
      city: places[0] ?? null,
      page,
      perPage,
    });
    return { ...result, items: withVisibleSource(result.items) };
  }

  const lists = await Promise.all(places.map((place) => readPlace(source, filters, place)));
  const seen = new Set<string>();
  const merged = withVisibleSource(
    lists.flat().filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true))),
  ).sort(compareNewsNewestFirst);
  const start = (page - 1) * perPage;
  return { items: merged.slice(start, start + perPage), total: merged.length, page, perPage };
}

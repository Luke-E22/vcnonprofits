// The Directory query (SPEC 5.4) on top of data.searchOrganizations.
//
// The city filter offers the quiz's city list (CITY_OPTIONS): the ten cities and Unincorporated
// Ventura County. organizations.city_normalized also holds postal place names (SPEC 7.2), and
// searchOrganizations filters on one city_normalized value, so a city option is first turned into
// the places it covers with the same table Donor Match uses (MATCH_CITY_OF_PLACE): Thousand Oaks
// covers Newbury Park (Thousand Oaks) and Westlake Village, Ojai covers Ojai Valley, and
// Unincorporated Ventura County covers the unincorporated places.
//
// One place is one call with the data layer's own order and paging. Several places are read in
// full and paged here, in the data layer's order:
// - with a search, the search is read without a city, already ranked (verified first, then
//   relevance, then name), and only the rows in the chosen places are kept, so a city never
//   changes the order of the matches it keeps;
// - without one, each place is read and the lists are merged verified first, then by name, which is
//   the data layer's order when there is no relevance to rank by.

import { CITIES, MATCH_CITY_OF_PLACE, type CityOption } from '@/data/cities';
import {
  DIRECTORY_MAX_PAGE_SIZE,
  DIRECTORY_PAGE_SIZE,
  type DataSource,
  type OrgCardData,
  type Paged,
  type SearchOrganizationsParams,
} from '@/lib/data/types';

import type { DirectoryFilters } from '@/components/directory/params';

/** A guard against a runaway read: the whole county is under 100 pages of 48. */
export const MAX_READ_PAGES = 200;

/** The city_normalized values a city option covers: the city itself first, then its postal places. */
export function placesForCity(city: CityOption): string[] {
  const own = (CITIES as readonly string[]).includes(city) ? [city] : [];
  const covered = Object.entries(MATCH_CITY_OF_PLACE)
    .filter(([, option]) => option === city)
    .map(([place]) => place);
  return [...own, ...covered];
}

type Query = Omit<DirectoryFilters, 'city' | 'page'>;

function baseParams(filters: Query) {
  return {
    q: filters.q || null,
    causes: filters.causes,
    verifiedOnly: filters.verified,
    size: filters.size,
  };
}

/** Every row a query returns, in the data layer's order. */
async function readAll(
  source: DataSource,
  params: Omit<SearchOrganizationsParams, 'page' | 'perPage'>,
): Promise<OrgCardData[]> {
  const query = { ...params, perPage: DIRECTORY_MAX_PAGE_SIZE };
  const first = await source.searchOrganizations({ ...query, page: 1 });
  const pages = Math.min(Math.ceil(first.total / DIRECTORY_MAX_PAGE_SIZE), MAX_READ_PAGES);
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, pages - 1) }, (_, index) =>
      source.searchOrganizations({ ...query, page: index + 2 }),
    ),
  );
  return [first, ...rest].flatMap((result) => result.items);
}

function compareVerifiedThenName(a: OrgCardData, b: OrgCardData): number {
  return Number(b.verified) - Number(a.verified) || a.name.localeCompare(b.name);
}

function uniqueById(rows: OrgCardData[]): OrgCardData[] {
  const seen = new Set<string>();
  return rows.filter((org) => (seen.has(org.id) ? false : (seen.add(org.id), true)));
}

/** Every organization in several places that matches the filters, in the data layer's order. */
async function readPlaces(
  source: DataSource,
  filters: Query,
  places: string[],
): Promise<OrgCardData[]> {
  if (filters.q) {
    const wanted = new Set(places);
    const ranked = await readAll(source, { ...baseParams(filters), city: null });
    return uniqueById(ranked.filter((org) => wanted.has(org.city_normalized ?? '')));
  }
  const lists = await Promise.all(
    places.map((place) => readAll(source, { ...baseParams(filters), city: place })),
  );
  return uniqueById(lists.flat()).sort(compareVerifiedThenName);
}

/** One page of Directory results for the filters in the URL. */
export async function searchDirectory(
  source: DataSource,
  filters: DirectoryFilters,
  perPage: number = DIRECTORY_PAGE_SIZE,
): Promise<Paged<OrgCardData>> {
  const places = filters.city ? placesForCity(filters.city) : [];

  if (places.length <= 1) {
    return source.searchOrganizations({
      ...baseParams(filters),
      city: places[0] ?? null,
      page: filters.page,
      perPage,
    });
  }

  const rows = await readPlaces(source, filters, places);
  const start = (filters.page - 1) * perPage;
  return {
    items: rows.slice(start, start + perPage),
    total: rows.length,
    page: filters.page,
    perPage,
  };
}

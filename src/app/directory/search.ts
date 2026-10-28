// The Directory query (SPEC 5.4): the filters in the URL as one data.searchOrganizations call.
//
// The city filter offers the quiz's city list (CITY_OPTIONS): the ten cities and Unincorporated
// Ventura County. The data layer turns a city option into every city_normalized place it covers
// (placesForCityOption in src/data/cities.ts: Thousand Oaks with Newbury Park (Thousand Oaks) and
// Westlake Village, Ojai with Ojai Valley, Unincorporated Ventura County with the unincorporated
// places) in both backends, so the option goes straight through and the page gets one ranked,
// paged result.

import {
  DIRECTORY_PAGE_SIZE,
  type DataSource,
  type OrgCardData,
  type Paged,
} from '@/lib/data/types';

import type { DirectoryFilters } from '@/components/directory/params';

/** One page of Directory results for the filters in the URL. */
export function searchDirectory(
  source: DataSource,
  filters: DirectoryFilters,
  perPage: number = DIRECTORY_PAGE_SIZE,
): Promise<Paged<OrgCardData>> {
  return source.searchOrganizations({
    q: filters.q || null,
    causes: filters.causes,
    city: filters.city,
    verifiedOnly: filters.verified,
    size: filters.size,
    page: filters.page,
    perPage,
  });
}

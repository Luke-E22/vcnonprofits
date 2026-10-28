// The Directory's URL (SPEC 5.4): every search and filter lives in the query string, so a result
// list is server rendered and linkable. Pure and client safe: the page parses with it and the
// filter bar and search form build links with it.
//
//   q        free text, a name, a city or an EIN (ignored below SEARCH_MIN_LENGTH characters)
//   cause    a cause area key from src/data/cause-areas.ts, repeated for each one chosen
//   city     one of CITY_OPTIONS from src/data/cities.ts
//   verified 1 for verified profiles only
//   size     a Size filter value from src/data/revenue-bands.ts
//   page     1-based; the only paging mechanism

import { CAUSE_AREAS, isCauseKey, type CauseKey } from '@/data/cause-areas';
import { isCityOption, type CityOption } from '@/data/cities';
import { sizeFilterOptions } from '@/data/revenue-bands';

export const DIRECTORY_PATH = '/directory';

/** The search box waits this long after the last keystroke before it searches. */
export const SEARCH_DEBOUNCE_MS = 250;

/** A query shorter than this is not a search (SPEC 5.4). An empty box lists everything. */
export const SEARCH_MIN_LENGTH = 2;

export interface DirectoryFilters {
  /** Trimmed; empty when there is no search. */
  q: string;
  /** Cause keys in the order CAUSE_AREAS lists them. */
  causes: CauseKey[];
  city: CityOption | null;
  verified: boolean;
  /** A Size filter value ('small', 'under-250k', ...). */
  size: string | null;
  page: number;
}

export type SearchParamsRecord = Record<string, string | string[] | undefined>;

export const EMPTY_FILTERS: DirectoryFilters = {
  q: '',
  causes: [],
  city: null,
  verified: false,
  size: null,
  page: 1,
};

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

function all(value: string | string[] | undefined): string[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

/** The query a search box value asks for: trimmed, '' for an empty box, null when too short. */
export function queryFromInput(value: string): string | null {
  const term = value.trim();
  if (term.length === 0) return '';
  return term.length >= SEARCH_MIN_LENGTH ? term : null;
}

export function isSizeFilterValue(value: unknown): value is string {
  return typeof value === 'string' && sizeFilterOptions.some((option) => option.value === value);
}

/** Cause keys deduplicated and put in CAUSE_AREAS order, so one filter set has one URL. */
export function orderedCauses(causes: readonly string[]): CauseKey[] {
  const wanted = new Set(causes.filter(isCauseKey));
  return CAUSE_AREAS.map((cause) => cause.key).filter((key) => wanted.has(key));
}

/** The filters a URL asks for. Anything unknown or malformed is dropped, never guessed at. */
export function parseDirectoryParams(params: SearchParamsRecord): DirectoryFilters {
  const q = queryFromInput(first(params.q)) ?? '';
  const city = first(params.city).trim();
  const size = first(params.size).trim();
  const verified = first(params.verified).trim().toLowerCase();
  const page = Number.parseInt(first(params.page), 10);
  return {
    q,
    causes: orderedCauses(all(params.cause).map((cause) => cause.trim())),
    city: isCityOption(city) ? city : null,
    verified: verified === '1' || verified === 'true',
    size: isSizeFilterValue(size) ? size : null,
    page: Number.isFinite(page) && page > 1 ? page : 1,
  };
}

/** True when a cause, city, verified or size filter is set. The search text is not a filter. */
export function hasActiveFilters(filters: DirectoryFilters): boolean {
  return (
    filters.causes.length > 0 || filters.city !== null || filters.verified || filters.size !== null
  );
}

/** How many filters are set: each cause area counts, and the city, Verified only and size. */
export function activeFilterCount(filters: DirectoryFilters): number {
  return (
    filters.causes.length +
    (filters.city !== null ? 1 : 0) +
    (filters.verified ? 1 : 0) +
    (filters.size !== null ? 1 : 0)
  );
}

/** The query string for a filter set, in a fixed order. Page 1 is left out. */
export function directoryQuery(filters: Partial<DirectoryFilters>): string {
  const params = new URLSearchParams();
  const q = (filters.q ?? '').trim();
  if (q) params.set('q', q);
  for (const cause of orderedCauses(filters.causes ?? [])) params.append('cause', cause);
  if (filters.city) params.set('city', filters.city);
  if (filters.verified) params.set('verified', '1');
  if (filters.size && isSizeFilterValue(filters.size)) params.set('size', filters.size);
  if (filters.page && filters.page > 1) params.set('page', String(Math.floor(filters.page)));
  return params.toString();
}

/** The Directory URL for a filter set. */
export function directoryHref(filters: Partial<DirectoryFilters>): string {
  const query = directoryQuery(filters);
  return query ? `${DIRECTORY_PATH}?${query}` : DIRECTORY_PATH;
}

/** The same search with every filter removed and the page reset. */
export function clearFiltersHref(filters: DirectoryFilters): string {
  return directoryHref({ q: filters.q });
}

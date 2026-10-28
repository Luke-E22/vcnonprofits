// The News feed filters (SPEC 5.6) as URL state: category, city, "Coalition only" and the page.
// Pure, so the server page, the client FilterBar and the RSS route read and write the same URL.

import { CAUSE_AREAS, NEWS_CATEGORIES, type NewsCategory } from '@/data/cause-areas';
import { CITY_OPTIONS, type CityOption } from '@/data/cities';

/** The feed's path. Every filter link starts here. */
export const NEWS_PATH = '/news';

/** The query parameters the feed reads, in the order links write them. */
export const NEWS_FILTER_PARAMS = {
  category: 'category',
  city: 'city',
  coalition: 'coalition',
  page: 'page',
} as const;

export interface NewsFilters {
  category: NewsCategory | null;
  city: CityOption | null;
  coalitionOnly: boolean;
}

export const NO_NEWS_FILTERS: NewsFilters = { category: null, city: null, coalitionOnly: false };

/** What Next.js hands a page as searchParams, or the URLSearchParams a route handler reads. */
export type SearchParamsInput =
  URLSearchParams | Record<string, string | string[] | undefined> | null | undefined;

function firstValue(params: SearchParamsInput, key: string): string | null {
  if (!params) return null;
  if (params instanceof URLSearchParams) return params.get(key);
  const value = params[key];
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

const CATEGORY_BY_LOWER = new Map<string, NewsCategory>(
  NEWS_CATEGORIES.map((category) => [category.toLowerCase(), category]),
);
const CATEGORY_BY_CAUSE_KEY = new Map<string, NewsCategory>(
  CAUSE_AREAS.map((cause) => [cause.key, cause.label]),
);
const CITY_BY_LOWER = new Map<string, CityOption>(
  CITY_OPTIONS.map((city) => [city.toLowerCase(), city]),
);

/**
 * A news category from a URL value: a cause area label or "Coalition", in any case, or a cause
 * area key such as arts_culture. Anything else is null.
 */
export function parseNewsCategory(value: string | null | undefined): NewsCategory | null {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return null;
  return CATEGORY_BY_LOWER.get(trimmed.toLowerCase()) ?? CATEGORY_BY_CAUSE_KEY.get(trimmed) ?? null;
}

/** One of the ten cities or unincorporated county, in any case. Anything else is null. */
export function parseNewsCity(value: string | null | undefined): CityOption | null {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return null;
  return CITY_BY_LOWER.get(trimmed.toLowerCase()) ?? null;
}

function parseFlag(value: string | null): boolean {
  return value !== null && ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

/** A 1-based page number. Blank, malformed or out of range input is page 1. */
export function parseNewsPage(value: string | null | undefined): number {
  const trimmed = (value ?? '').trim();
  if (!/^\d{1,6}$/.test(trimmed)) return 1;
  return Math.max(1, Number.parseInt(trimmed, 10));
}

/** The filters and page a feed URL asks for. Unknown values are ignored, not errors. */
export function parseNewsSearchParams(params: SearchParamsInput): NewsFilters & { page: number } {
  return {
    category: parseNewsCategory(firstValue(params, NEWS_FILTER_PARAMS.category)),
    city: parseNewsCity(firstValue(params, NEWS_FILTER_PARAMS.city)),
    coalitionOnly: parseFlag(firstValue(params, NEWS_FILTER_PARAMS.coalition)),
    page: parseNewsPage(firstValue(params, NEWS_FILTER_PARAMS.page)),
  };
}

/** True when any filter narrows the feed. */
export function hasNewsFilters(filters: NewsFilters): boolean {
  return Boolean(filters.category || filters.city || filters.coalitionOnly);
}

/**
 * The feed URL for a set of filters and a page. Page 1 and empty filters are left out, so the
 * unfiltered first page is plain /news and every link is stable and shareable.
 */
export function newsHref(filters: NewsFilters, page = 1): string {
  const params = new URLSearchParams();
  if (filters.category) params.set(NEWS_FILTER_PARAMS.category, filters.category);
  if (filters.city) params.set(NEWS_FILTER_PARAMS.city, filters.city);
  if (filters.coalitionOnly) params.set(NEWS_FILTER_PARAMS.coalition, '1');
  if (page > 1) params.set(NEWS_FILTER_PARAMS.page, String(Math.floor(page)));
  const query = params.toString();
  return query ? `${NEWS_PATH}?${query}` : NEWS_PATH;
}

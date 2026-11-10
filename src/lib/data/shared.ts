// Pure helpers both backends share: parameter normalization, id checks and row shaping. Nothing
// here touches a file, the network or a database.

import { causeKeyFromLabel, isCauseKey } from '@/data/cause-areas';
import { isCityOption, placesForCityOption } from '@/data/cities';
import { isRevenueBand, revenueBandForSizeFilter, type RevenueBand } from '@/data/revenue-bands';
import { normalizeVector, type OrgCandidate } from '@/lib/match/types';
import type {
  MatchCandidate,
  NewsItem,
  Organization,
  SearchOrganizationsRow,
} from '@/lib/supabase/types';

import {
  DIRECTORY_MAX_PAGE_SIZE,
  DIRECTORY_PAGE_SIZE,
  NEWS_MAX_PAGE_SIZE,
  NEWS_PAGE_SIZE,
  ORGANIZATION_PICK_LIMIT,
  ORGANIZATION_PICK_MAX_LIMIT,
  type ListNewsParams,
  type MatchResultOrganization,
  type NewsItemWithOrg,
  type NewsOrganizationRef,
  type OrgCardData,
  type OrgPick,
  type SearchOrganizationsParams,
} from './types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a canonical UUID string. Ids come from URLs, so they are checked before any lookup. */
export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/**
 * The nine EIN digits in a search term, or null. Mirrors search_organizations: every non-digit is
 * dropped and only exactly nine digits count, so "77-0406042" and "770406042" both match.
 */
export function einDigits(value: string | null | undefined): string | null {
  const digits = (value ?? '').replace(/\D/g, '');
  return digits.length === 9 ? digits : null;
}

function clampPage(page: number | undefined): number {
  if (typeof page !== 'number' || !Number.isFinite(page)) return 1;
  return Math.max(1, Math.floor(page));
}

function clampPerPage(perPage: number | undefined, fallback: number, max: number): number {
  if (typeof perPage !== 'number' || !Number.isFinite(perPage)) return fallback;
  return Math.min(max, Math.max(1, Math.floor(perPage)));
}

/** The 0-based inclusive range PostgREST wants for a page. */
export function pageRange(page: number, perPage: number): { from: number; to: number } {
  const from = (page - 1) * perPage;
  return { from, to: from + perPage - 1 };
}

/**
 * The city_normalized values a city filter covers: every place a CITY_OPTIONS value covers
 * (placesForCityOption), or the value itself as one place. Null for no filter.
 */
export function placesForCityFilter(city: string | null | undefined): string[] | null {
  const trimmed = (city ?? '').trim();
  if (!trimmed) return null;
  return isCityOption(trimmed) ? placesForCityOption(trimmed) : [trimmed];
}

export interface NormalizedSearchParams {
  /** Trimmed; empty lists everything. */
  q: string;
  /** Cause keys, labels mapped to keys, duplicates removed. */
  causes: string[];
  /** The city filter as given, trimmed. */
  city: string | null;
  /** The city_normalized values the city filter covers (placesForCityFilter), or null. */
  cities: string[] | null;
  verifiedOnly: boolean;
  /** The revenue band to filter on, or null for no size filter. */
  size: RevenueBand | null;
  page: number;
  perPage: number;
}

/** A cause area key from a key or a display label; anything else comes back unchanged. */
export function causeKeyOf(value: string): string {
  const trimmed = value.trim();
  if (isCauseKey(trimmed)) return trimmed;
  return causeKeyFromLabel(trimmed) ?? trimmed;
}

/** The revenue band behind a size filter: a band label or a Size filter value. Unknown is no filter. */
export function revenueBandOf(size: string | null | undefined): RevenueBand | null {
  const trimmed = (size ?? '').trim();
  if (!trimmed) return null;
  if (isRevenueBand(trimmed)) return trimmed;
  return revenueBandForSizeFilter(trimmed);
}

export function normalizeSearchParams(params: SearchOrganizationsParams): NormalizedSearchParams {
  const causes = [
    ...new Set((params.causes ?? []).map(causeKeyOf).filter((cause) => cause.length > 0)),
  ];
  const city = (params.city ?? '').trim();
  return {
    q: (params.q ?? '').trim(),
    causes,
    city: city || null,
    cities: placesForCityFilter(city),
    verifiedOnly: Boolean(params.verifiedOnly),
    size: revenueBandOf(params.size),
    page: clampPage(params.page),
    perPage: clampPerPage(params.perPage, DIRECTORY_PAGE_SIZE, DIRECTORY_MAX_PAGE_SIZE),
  };
}

export interface NormalizedNewsParams {
  category: string | null;
  /** The city filter as given, trimmed. */
  city: string | null;
  /** The city_normalized values the city filter covers (placesForCityFilter), or null. */
  cities: string[] | null;
  coalitionOnly: boolean;
  page: number;
  perPage: number;
}

export function normalizeNewsParams(params: ListNewsParams): NormalizedNewsParams {
  const category = (params.category ?? '').trim();
  const city = (params.city ?? '').trim();
  return {
    category: category || null,
    city: city || null,
    cities: placesForCityFilter(city),
    coalitionOnly: Boolean(params.coalitionOnly),
    page: clampPage(params.page),
    perPage: clampPerPage(params.perPage, NEWS_PAGE_SIZE, NEWS_MAX_PAGE_SIZE),
  };
}

export function clampPickLimit(limit: number | undefined): number {
  return clampPerPage(limit, ORGANIZATION_PICK_LIMIT, ORGANIZATION_PICK_MAX_LIMIT);
}

/** A story the public may read: published, with a publication time that has passed. */
export function isPublishedNews(
  item: Pick<NewsItem, 'status' | 'published_at'>,
  now: Date,
): boolean {
  if (item.status !== 'published' || !item.published_at) return false;
  const publishedAt = new Date(item.published_at);
  return !Number.isNaN(publishedAt.getTime()) && publishedAt.getTime() <= now.getTime();
}

/**
 * A coalition announcement is the coalition's own. A member story or an RSS item goes out under
 * its organization, and only while the public can see that organization: a profile the IRS
 * refresh or an admin hid comes back with no organization, and its stories are left out rather
 * than shown under the coalition's name (SPEC 5.6, 12).
 */
export function hasPublicSource(item: Pick<NewsItemWithOrg, 'source' | 'organization'>): boolean {
  return item.source === 'coalition' || item.organization !== null;
}

/**
 * A story the public may read on any page: published and dated in the past, not hidden by an
 * admin (moderated), and with a public source (hasPublicSource). The Supabase backend asks the
 * database for the same rows; this is the same rule in JavaScript.
 */
export function isPublicNews(
  item: Pick<NewsItemWithOrg, 'status' | 'published_at' | 'moderated' | 'source' | 'organization'>,
  now: Date,
): boolean {
  return isPublishedNews(item, now) && item.moderated !== true && hasPublicSource(item);
}

/** Member and coalition stories have a page at /news/[slug]; RSS items only link out (SPEC 5.6). */
export function hasStoryPage(item: Pick<NewsItem, 'source' | 'external' | 'slug'>): boolean {
  return (
    Boolean(item.slug) &&
    !item.external &&
    (item.source === 'member' || item.source === 'coalition')
  );
}

/** The statuses a policy read returns (SPEC 5.8): published and adopted, plus draft on request. */
export function policyStatuses(includeDrafts: boolean | undefined): string[] {
  return includeDrafts ? ['draft', 'published', 'adopted'] : ['published', 'adopted'];
}

/** Newest first by published_at; ties by created_at, then id, so paging is stable. */
export function compareNewsNewestFirst(
  a: Pick<NewsItem, 'published_at' | 'created_at' | 'id'>,
  b: Pick<NewsItem, 'published_at' | 'created_at' | 'id'>,
): number {
  const byPublished = Date.parse(b.published_at ?? '') - Date.parse(a.published_at ?? '');
  if (byPublished) return byPublished;
  const byCreated = Date.parse(b.created_at) - Date.parse(a.created_at);
  if (byCreated) return byCreated;
  return a.id.localeCompare(b.id);
}

/** The settings keys settings_get returns to the public: tunables and generated stats, never a secret. */
export function isPublicSettingKey(key: string): boolean {
  return key.startsWith('match.') || key.startsWith('stats.') || key.startsWith('featured.');
}

/**
 * SPEC 7.3 and 12: a profile is public only while its IRS status is active and no admin has hidden
 * it or merged it into another (admin_hidden). The same rule the organizations_public_select
 * policy applies, so preview mode shows what production shows. A member still reads their own
 * hidden organization through the dashboard, not through this.
 */
export function isPublicOrganization(
  row: Pick<Organization, 'irs_status' | 'admin_hidden'>,
): boolean {
  return row.irs_status === 'active' && row.admin_hidden !== true;
}

/** The row when it is public (isPublicOrganization), else null. */
export function visibleOrganization<T extends Pick<Organization, 'irs_status' | 'admin_hidden'>>(
  row: T | null | undefined,
): T | null {
  return row && isPublicOrganization(row) ? row : null;
}

/** The distinct canonical UUIDs in a list, in order, capped. Anything else is dropped. */
export function uniqueUuids(ids: readonly unknown[], limit: number): string[] {
  const seen = new Set<string>();
  for (const id of ids) {
    if (!isUuid(id)) continue;
    seen.add(id.toLowerCase());
    if (seen.size >= limit) break;
  }
  return [...seen];
}

/** Rows in the order of an id list; an id with no row is skipped. */
export function orderByIds<T extends { id: string }>(
  rows: readonly T[],
  ids: readonly string[],
): T[] {
  const byId = new Map(rows.map((row) => [row.id.toLowerCase(), row]));
  const ordered: T[] = [];
  for (const id of ids) {
    const row = byId.get(id.toLowerCase());
    if (row) ordered.push(row);
  }
  return ordered;
}

export function toOrgCardData(row: SearchOrganizationsRow | OrgCardData): OrgCardData {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    city_normalized: row.city_normalized,
    revenue_band: row.revenue_band,
    cause_areas: row.cause_areas,
    mission: row.mission,
    verified: row.verified,
    featured: row.featured,
    updated_at: row.updated_at,
  };
}

/** The results page row (SPEC 5.3) from an organizations row or a narrower select of it. */
export function toMatchResultOrganization(
  row: MatchResultOrganization | Organization,
): MatchResultOrganization {
  return {
    ...toOrgCardData(row),
    match_vector: row.match_vector,
    countywide: row.countywide,
    cities_served: row.cities_served,
    founding_partner: row.founding_partner,
    donor_match_eligible: row.donor_match_eligible,
    irs_status: row.irs_status,
    revenue_source: row.revenue_source,
  };
}

export type OrgPickSource = Pick<
  Organization,
  'id' | 'slug' | 'name' | 'ein' | 'city_normalized' | 'verified' | 'claimed_by'
>;

export function toOrgPick(row: OrgPickSource): OrgPick {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    ein: row.ein,
    city_normalized: row.city_normalized,
    verified: row.verified,
    claimed: row.claimed_by !== null && row.claimed_by !== undefined,
  };
}

/** A website or a Donate link with any text in it: match_candidates' can_act, for preview mode. */
export function canActOn(row: Pick<Organization, 'website' | 'donate_url'>): boolean {
  return `${row.website ?? ''}${row.donate_url ?? ''}`.trim() !== '';
}

/**
 * A match_candidates row, or an organizations row with featured_active decided by the caller, as
 * the OrgCandidate src/lib/match scores. The stored jsonb is coerced to a complete vector. verified
 * is read when the row carries it (an organizations row does, and so does a match_candidates row
 * since 20261028000400; readMatchCandidates passes it either way, from its own read of the
 * verified ids on an older database), and breaks ties in the ranking. can_act comes only from a
 * match_candidates row since 20261110000100, or from the preview data's canActOn: any other row
 * has none, and that reads as false.
 */
export function toOrgCandidate(
  row: Pick<
    MatchCandidate,
    | 'id'
    | 'slug'
    | 'name'
    | 'city_normalized'
    | 'cities_served'
    | 'countywide'
    | 'founding_partner'
    | 'donor_match_eligible'
    | 'irs_status'
    | 'match_vector'
  > & { verified?: boolean | null; can_act?: boolean | null },
  featuredActive: boolean,
  verified: boolean = row.verified === true,
): OrgCandidate {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    city_normalized: row.city_normalized,
    cities_served: row.cities_served ?? [],
    countywide: row.countywide,
    featured_active: featuredActive,
    founding_partner: row.founding_partner,
    donor_match_eligible: row.donor_match_eligible,
    irs_status: row.irs_status,
    verified,
    can_act: row.can_act === true,
    vector: normalizeVector(row.match_vector),
  };
}

/** The embedded organizations value PostgREST returns: an object, a one-element array, or null. */
export function toOrganizationRef(value: unknown): NewsOrganizationRef | null {
  const candidate = Array.isArray(value) ? value[0] : value;
  if (!candidate || typeof candidate !== 'object') return null;
  const record = candidate as Record<string, unknown>;
  if (typeof record.name !== 'string' || typeof record.slug !== 'string') return null;
  return {
    name: record.name,
    slug: record.slug,
    city_normalized: typeof record.city_normalized === 'string' ? record.city_normalized : null,
  };
}

/** Split a news_items row joined with organizations(...) into the row and its organization. */
export function toNewsItemWithOrg(raw: NewsItem & { organizations?: unknown }): NewsItemWithOrg {
  const { organizations, ...item } = raw;
  return { ...item, organization: toOrganizationRef(organizations) };
}

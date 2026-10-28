// The Directory's part of /sitemap.xml (SPEC 3, 13 Phase 2), and the shared reads the sitemap
// uses: one entry per public organization profile (active organizations an admin has not hidden,
// SPEC 7.3), dated by the organization's updated_at.
//
// Two ways to read the records:
// - A data source that offers listSitemapRecords (SitemapReads below) returns every profile,
//   story and position slug with its updated_at in one narrow read. The sitemap uses it whenever it
//   is there: a few keyset pages of slugs instead of the Directory search, and, read through a
//   client that sends no cookies, a route Next can cache (sitemap.ts exports revalidate).
// - Otherwise the profiles come from data.searchOrganizations in pages of 48, the Directory's own
//   read, with at most SITEMAP_READ_CONCURRENCY pages in flight at a time so a crawler's hit never
//   sends eighty calls at once. updated_at comes on every search row, so no profile is read twice.

import type { MetadataRoute } from 'next';
import { DIRECTORY_MAX_PAGE_SIZE, type DataSource, type OrgCardData } from '@/lib/data/types';

/** A guard against a runaway loop: 400 pages of 48 is five times the county. */
export const MAX_SITEMAP_PAGES = 400;

/** How many page reads the paged fallback keeps in flight at once. */
export const SITEMAP_READ_CONCURRENCY = 6;

export interface OrganizationSitemapOptions {
  /** The site origin, for absolute URLs. */
  origin: string;
}

/** One record the sitemap lists: its slug and when it last changed. */
export interface SitemapRecord {
  slug: string;
  updated_at: string | null;
}

/** Everything /sitemap.xml lists beyond the static routes. */
export interface SitemapRecords {
  /** Every public profile: active, not hidden or merged by an admin. */
  organizations: SitemapRecord[];
  /** Every published, due member or coalition story with a page of its own; RSS items link out. */
  stories: SitemapRecord[];
  /** Published and adopted policy positions; never a draft. */
  positions: SitemapRecord[];
}

/**
 * The narrow read a data source may offer for the sitemap. It is optional so the sitemap works on
 * any DataSource; one that has it is read through it instead of the paged Directory and News reads,
 * which cap the stories at the newest 12,000 published items, RSS imports included.
 */
export interface SitemapReads {
  listSitemapRecords(): Promise<SitemapRecords>;
}

/** True when the data source offers the sitemap's narrow read. */
export function hasSitemapReads<T extends object>(source: T): source is T & SitemapReads {
  return typeof (source as Partial<SitemapReads>).listSitemapRecords === 'function';
}

/**
 * Pages 2 to lastPage through read, in page order, with at most `concurrency` reads in flight.
 * Page 1 is the caller's, since its total says how many pages there are.
 */
export async function readRemainingPages<T>(
  lastPage: number,
  read: (page: number) => Promise<T>,
  concurrency: number = SITEMAP_READ_CONCURRENCY,
): Promise<T[]> {
  const width = Math.max(1, Math.floor(concurrency));
  const results: T[] = [];
  for (let start = 2; start <= lastPage; start += width) {
    const batch = Array.from({ length: Math.min(width, lastPage - start + 1) }, (_, index) =>
      read(start + index),
    );
    results.push(...(await Promise.all(batch)));
  }
  return results;
}

/** Every public organization the Directory lists, in its order, through the paged search. */
export async function listAllOrganizations(source: DataSource): Promise<OrgCardData[]> {
  const first = await source.searchOrganizations({ page: 1, perPage: DIRECTORY_MAX_PAGE_SIZE });
  const pages = Math.min(Math.ceil(first.total / DIRECTORY_MAX_PAGE_SIZE), MAX_SITEMAP_PAGES);
  const rest = await readRemainingPages(pages, (page) =>
    source.searchOrganizations({ page, perPage: DIRECTORY_MAX_PAGE_SIZE }),
  );
  const seen = new Set<string>();
  return [first, ...rest]
    .flatMap((result) => result.items)
    .filter((org) => (seen.has(org.slug) ? false : (seen.add(org.slug), true)));
}

function validDate(value: string | null | undefined): Date | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export function profilePath(slug: string): string {
  return `/directory/${encodeURIComponent(slug)}`;
}

/**
 * One entry per record under `prefix`, dated by updated_at when it parses; a slug listed twice is
 * listed once, and a blank slug never.
 */
export function recordEntries(
  records: readonly SitemapRecord[],
  origin: string,
  prefix: string,
): MetadataRoute.Sitemap {
  const base = origin.replace(/\/+$/, '');
  const seen = new Set<string>();
  const entries: MetadataRoute.Sitemap = [];
  for (const record of records) {
    if (!record.slug || seen.has(record.slug)) continue;
    seen.add(record.slug);
    const entry: MetadataRoute.Sitemap[number] = {
      url: `${base}${prefix}/${encodeURIComponent(record.slug)}`,
    };
    const lastModified = validDate(record.updated_at);
    if (lastModified) entry.lastModified = lastModified;
    entries.push(entry);
  }
  return entries;
}

/** The public profiles as sitemap records, through the narrow read when the source has it. */
export async function organizationRecords(source: DataSource): Promise<SitemapRecord[]> {
  if (hasSitemapReads(source)) return (await source.listSitemapRecords()).organizations;
  const organizations = await listAllOrganizations(source);
  return organizations.map((org) => ({ slug: org.slug, updated_at: org.updated_at }));
}

/** One sitemap entry per public organization profile, dated by the row's updated_at. */
export async function organizationSitemapEntries(
  source: DataSource,
  { origin }: OrganizationSitemapOptions,
): Promise<MetadataRoute.Sitemap> {
  return recordEntries(await organizationRecords(source), origin, '/directory');
}

/** The newest lastModified among entries, for the Directory index itself. */
export function newestModified(entries: MetadataRoute.Sitemap): Date | undefined {
  let newest: Date | undefined;
  for (const entry of entries) {
    const value = entry.lastModified;
    const date = value instanceof Date ? value : validDate(value);
    if (date && (!newest || date > newest)) newest = date;
  }
  return newest;
}

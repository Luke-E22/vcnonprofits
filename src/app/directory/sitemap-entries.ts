// The Directory's part of /sitemap.xml (SPEC 3, 13 Phase 2): one entry per public organization
// profile, read through data.searchOrganizations in pages of 48 so the sitemap sees exactly what
// the Directory lists (active organizations an admin has not hidden, SPEC 7.3).
//
// lastModified is the organization's updated_at, which every search row carries, so the sitemap
// needs no second read per organization in either backend.

import type { MetadataRoute } from 'next';
import { DIRECTORY_MAX_PAGE_SIZE, type DataSource, type OrgCardData } from '@/lib/data/types';

/** A guard against a runaway loop: 400 pages of 48 is five times the county. */
export const MAX_SITEMAP_PAGES = 400;

export interface OrganizationSitemapOptions {
  /** The site origin, for absolute URLs. */
  origin: string;
}

/** Every public organization the Directory lists, in its order. */
export async function listAllOrganizations(source: DataSource): Promise<OrgCardData[]> {
  const first = await source.searchOrganizations({ page: 1, perPage: DIRECTORY_MAX_PAGE_SIZE });
  const pages = Math.min(Math.ceil(first.total / DIRECTORY_MAX_PAGE_SIZE), MAX_SITEMAP_PAGES);
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, pages - 1) }, (_, index) =>
      source.searchOrganizations({ page: index + 2, perPage: DIRECTORY_MAX_PAGE_SIZE }),
    ),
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

/** One sitemap entry per public organization profile, dated by the row's updated_at. */
export async function organizationSitemapEntries(
  source: DataSource,
  { origin }: OrganizationSitemapOptions,
): Promise<MetadataRoute.Sitemap> {
  const base = origin.replace(/\/+$/, '');
  const organizations = await listAllOrganizations(source);
  return organizations.map((org) => {
    const entry: MetadataRoute.Sitemap[number] = { url: `${base}${profilePath(org.slug)}` };
    const lastModified = validDate(org.updated_at);
    if (lastModified) entry.lastModified = lastModified;
    return entry;
  });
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

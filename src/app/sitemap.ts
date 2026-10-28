import type { MetadataRoute } from 'next';
import { site } from '@/config/site';
import { data, isPreviewMode } from '@/lib/data';
import { hasStoryPage } from '@/lib/data/shared';
import { NEWS_MAX_PAGE_SIZE, type DataSource } from '@/lib/data/types';

import { newestModified, organizationSitemapEntries } from './directory/sitemap-entries';

/**
 * The public pages that are not one record of a table (SPEC 3). /privacy and /terms are left out
 * while they carry noindex for the placeholder text (SPEC 14 item 10); add them here when the
 * final text lands and the noindex comes off, since a sitemap should list indexable pages only.
 */
const STATIC_ROUTES = ['/', '/match', '/directory', '/news', '/join', '/about'] as const;

/** A guard against a runaway loop: 200 pages of 60 stories. */
const MAX_NEWS_PAGES = 200;

function dateOf(value: string | null | undefined): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function entry(url: string, lastModified?: Date): MetadataRoute.Sitemap[number] {
  return lastModified ? { url, lastModified } : { url };
}

/** Member and coalition stories with a page of their own; RSS items link out (SPEC 3, 5.6). */
async function storyEntries(source: DataSource, origin: string): Promise<MetadataRoute.Sitemap> {
  const query = { page: 1, perPage: NEWS_MAX_PAGE_SIZE };
  const first = await source.listNews(query);
  const pages = Math.min(Math.ceil(first.total / NEWS_MAX_PAGE_SIZE), MAX_NEWS_PAGES);
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, pages - 1) }, (_, index) =>
      source.listNews({ ...query, page: index + 2 }),
    ),
  );
  const bySlug = new Map<string, Date | undefined>();
  for (const item of [first, ...rest].flatMap((result) => result.items)) {
    if (item.slug && hasStoryPage(item) && !bySlug.has(item.slug)) {
      bySlug.set(item.slug, dateOf(item.updated_at));
    }
  }
  return [...bySlug].map(([slug, lastModified]) =>
    entry(`${origin}/news/${encodeURIComponent(slug)}`, lastModified),
  );
}

/** Published and adopted policy positions; a draft is never listed (SPEC 5.8, 5.9). */
async function policyEntries(source: DataSource, origin: string): Promise<MetadataRoute.Sitemap> {
  const positions = await source.listPolicyPositions();
  return positions.map((position) =>
    entry(
      `${origin}/about/policy/${encodeURIComponent(position.slug)}`,
      dateOf(position.updated_at),
    ),
  );
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = site.url.replace(/\/+$/, '');
  const [organizations, stories, positions] = await Promise.all([
    organizationSitemapEntries(data, { origin, lookupUpdatedAt: isPreviewMode() }),
    storyEntries(data, origin),
    policyEntries(data, origin),
  ]);
  // The Directory index changes when a profile does. The other static routes carry no date.
  const directoryModified = newestModified(organizations);
  const pages = STATIC_ROUTES.map((route) =>
    entry(
      `${origin}${route === '/' ? '' : route}`,
      route === '/directory' ? directoryModified : undefined,
    ),
  );
  return [...pages, ...organizations, ...stories, ...positions];
}

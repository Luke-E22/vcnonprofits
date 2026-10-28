import type { MetadataRoute } from 'next';
import { site } from '@/config/site';
import { data } from '@/lib/data';
import { hasStoryPage } from '@/lib/data/shared';
import { NEWS_MAX_PAGE_SIZE, type DataSource } from '@/lib/data/types';

import {
  hasSitemapReads,
  listAllOrganizations,
  newestModified,
  readRemainingPages,
  recordEntries,
  type SitemapRecord,
  type SitemapRecords,
} from './directory/sitemap-entries';

/**
 * Cache the sitemap for an hour. It takes effect once every read the route makes leaves cookies
 * alone: preview mode today, and Supabase mode when the data layer serves listSitemapRecords
 * through a client that sends no cookies (src/app/directory/sitemap-entries.ts). Until then a read
 * through the cookie-bound client makes Next render the route per request, as it does now.
 */
export const revalidate = 3600;

/**
 * The public pages that are not one record of a table (SPEC 3). /privacy and /terms are left out
 * while they carry noindex for the placeholder text (SPEC 14 item 10); add them here when the
 * final text lands and the noindex comes off, since a sitemap should list indexable pages only.
 */
const STATIC_ROUTES = ['/', '/match', '/directory', '/news', '/join', '/about'] as const;

/**
 * A guard against a runaway loop in the paged fallback: 200 pages of 60 stories. The fallback
 * reads every published item, RSS imports included, so past 12,000 of them the oldest member
 * stories drop out; a data source with listSitemapRecords reads the stories alone and has no cap.
 */
const MAX_NEWS_PAGES = 200;

function entry(url: string): MetadataRoute.Sitemap[number] {
  return { url };
}

/** Member and coalition stories with a page of their own, through the paged News read. */
async function pagedStoryRecords(source: DataSource): Promise<SitemapRecord[]> {
  const query = { page: 1, perPage: NEWS_MAX_PAGE_SIZE };
  const first = await source.listNews(query);
  const pages = Math.min(Math.ceil(first.total / NEWS_MAX_PAGE_SIZE), MAX_NEWS_PAGES);
  const rest = await readRemainingPages(pages, (page) => source.listNews({ ...query, page }));
  return [first, ...rest]
    .flatMap((result) => result.items)
    .filter((item) => hasStoryPage(item))
    .map((item) => ({ slug: item.slug as string, updated_at: item.updated_at }));
}

/**
 * Everything the sitemap lists beyond the static routes: the data layer's narrow read when it has
 * one, otherwise the Directory search, the News feed and the Policy Agenda list, paged.
 */
async function sitemapRecords(source: DataSource): Promise<SitemapRecords> {
  if (hasSitemapReads(source)) return source.listSitemapRecords();
  const [organizations, stories, positions] = await Promise.all([
    listAllOrganizations(source),
    pagedStoryRecords(source),
    // Published and adopted positions; a draft is never listed (SPEC 5.8, 5.9).
    source.listPolicyPositions(),
  ]);
  return {
    organizations: organizations.map((org) => ({ slug: org.slug, updated_at: org.updated_at })),
    stories,
    positions: positions.map((position) => ({
      slug: position.slug,
      updated_at: position.updated_at,
    })),
  };
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = site.url.replace(/\/+$/, '');
  const records = await sitemapRecords(data);
  const organizations = recordEntries(records.organizations, origin, '/directory');
  // Member and coalition stories only; an RSS item links out and has no page (SPEC 3, 5.6).
  const stories = recordEntries(records.stories, origin, '/news');
  const positions = recordEntries(records.positions, origin, '/about/policy');
  // The Directory index changes when a profile does. The other static routes carry no date.
  const directoryModified = newestModified(organizations);
  const pages = STATIC_ROUTES.map((route) => {
    const page = entry(`${origin}${route === '/' ? '' : route}`);
    if (route === '/directory' && directoryModified) page.lastModified = directoryModified;
    return page;
  });
  return [...pages, ...organizations, ...stories, ...positions];
}

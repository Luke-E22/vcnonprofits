import type { MetadataRoute } from 'next';
import { site } from '@/config/site';
import { data } from '@/lib/data';

import { newestModified, recordEntries } from './directory/sitemap-entries';

/**
 * Cache the sitemap for an hour. It takes effect when the route's one read leaves cookies alone,
 * as it does in preview mode; a read through the cookie-bound request client makes Next render the
 * route per request instead.
 */
export const revalidate = 3600;

/**
 * The public pages that are not one record of a table (SPEC 3). /privacy and /terms are left out
 * while they carry noindex for the placeholder text (SPEC 14 item 10); add them here when the
 * final text lands and the noindex comes off, since a sitemap should list indexable pages only.
 */
const STATIC_ROUTES = ['/', '/match', '/directory', '/news', '/join', '/about'] as const;

function entry(url: string): MetadataRoute.Sitemap[number] {
  return { url };
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = site.url.replace(/\/+$/, '');
  // One read for everything beyond the static routes. The data layer pages it past PostgREST's
  // 1,000 row cap and lists only what has a public page: active profiles an admin has not hidden,
  // published member and coalition stories (an RSS item links out and has no page, SPEC 3, 5.6)
  // and published or adopted positions (never a draft, SPEC 5.8, 5.9).
  const records = await data.listSitemapRecords();
  const organizations = recordEntries(records.organizations, origin, '/directory');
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

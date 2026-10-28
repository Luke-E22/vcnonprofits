// The site-wide RSS output (SPEC 5.6, 9): News rows from the data layer as an RSS 2.0 document.
// Member and coalition stories link to their page on this site; RSS imports link to the member's
// own site, as they do in the feed on /news. A story whose organization the public cannot see is
// left out (src/components/news/source.ts), never credited to the coalition.

import { newsHref } from '@/components/news/filters';
import { withVisibleSource } from '@/components/news/source';
import { site } from '@/config/site';
import type { NewsCategory } from '@/data/cause-areas';
import { hasStoryPage } from '@/lib/data/shared';
import type { NewsItemWithOrg } from '@/lib/data/types';

import { escapeHtml, rssDocument, type RssItem } from './rss-xml';

export const FEED_TITLE = 'Ventura County Nonprofits News';
export const FEED_DESCRIPTION = "What the county's nonprofits are publishing, in one feed.";
export const FEED_LANGUAGE = 'en-us';
/** How many of the newest published items the feed carries. */
export const FEED_ITEM_LIMIT = 50;
export const FEED_PATH = '/news/feed.xml';

/** The site origin without a trailing slash, for the absolute links a feed needs. */
export function siteBase(): string {
  return site.url.replace(/\/+$/, '');
}

function validDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Where an item points: the source for an RSS import, the story page for everything else. */
export function newsItemLink(item: NewsItemWithOrg, base: string): string {
  if (item.external || item.source === 'rss') return item.url ?? `${base}/news`;
  if (hasStoryPage(item) && item.slug) return `${base}/news/${encodeURIComponent(item.slug)}`;
  return item.url ?? `${base}/news`;
}

/** An item for the feed. The excerpt is plain text, so it is HTML-escaped for the description. */
export function newsToRssItem(item: NewsItemWithOrg, base: string): RssItem {
  const excerpt = item.excerpt?.trim();
  return {
    title: item.headline,
    link: newsItemLink(item, base),
    guid: item.id,
    pubDate: validDate(item.published_at),
    description: excerpt ? escapeHtml(excerpt) : null,
    category: item.category,
    creator: item.organization?.name ?? (item.source === 'coalition' ? site.name : null),
  };
}

/** The feed address for a category, or the whole feed. */
export function feedUrl(base: string, category: NewsCategory | null): string {
  return category
    ? `${base}${FEED_PATH}?category=${encodeURIComponent(category)}`
    : `${base}${FEED_PATH}`;
}

export interface NewsFeedInput {
  items: readonly NewsItemWithOrg[];
  category: NewsCategory | null;
  base?: string;
  now?: Date;
}

/**
 * The RSS 2.0 document for a page of News, newest first as given. lastBuildDate is the newest
 * item's publication time, or now for an empty feed. A category feed names its category in the
 * channel title so a reader subscribed to several can tell them apart.
 */
export function newsFeedXml({
  items,
  category,
  base = siteBase(),
  now = new Date(),
}: NewsFeedInput) {
  const shown = withVisibleSource(items);
  const newest = shown
    .map((item) => validDate(item.published_at))
    .filter((date): date is Date => date !== null)
    .reduce<Date | null>((latest, date) => (!latest || date > latest ? date : latest), null);
  return rssDocument(
    {
      title: category ? `${FEED_TITLE}: ${category}` : FEED_TITLE,
      link: `${base}${newsHref({ category, city: null, coalitionOnly: false })}`,
      description: FEED_DESCRIPTION,
      language: FEED_LANGUAGE,
      lastBuildDate: newest ?? now,
      selfUrl: feedUrl(base, category),
    },
    shown.map((item) => newsToRssItem(item, base)),
  );
}

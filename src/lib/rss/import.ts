// Pure import planning for the hourly RSS cron (SPEC 9). Nothing here touches the network or the
// database: the cron fetches, parses, calls planImport or planFailure, and writes what comes back.

import type { NewsCategory } from '@/data/cause-areas';
import { excerptFromText } from '@/lib/news/excerpt';
import { newsSlug } from '@/lib/news/slug';
import { itemsToImport, shortHash } from './dedupe';
import type { ParsedFeed } from './parse';

/** Consecutive failures before a feed is paused and the member is emailed. */
export const PAUSE_AFTER_FAILURES = 10;
const STATUS_MAX_LENGTH = 200;
/** Characters of the key hash that end an imported item's slug. */
const SLUG_HASH_LENGTH = 8;

/** The rss_feeds columns the planner reads. org_id is the organization the items belong to. */
export type FeedRecord = {
  org_id: string;
  url: string;
  last_fetched_at: string | null;
  last_status: string | null;
  etag: string | null;
  error_count: number | null;
};

/** The rss_feeds columns the cron writes back after a run. */
export type FeedUpdate = {
  last_fetched_at: string;
  last_status: string;
  etag: string | null;
  error_count: number;
};

/** A news_items row for an imported item. */
export type NewsItemInsert = {
  org_id: string;
  slug: string;
  headline: string;
  excerpt: string;
  url: string;
  external: true;
  category: NewsCategory;
  source: 'rss';
  status: 'published';
  published_at: string;
  rss_guid: string;
};

export type PlanImportInput = {
  feed: FeedRecord;
  /** The organization's primary cause area, the default category for imported items. */
  primaryCategory: NewsCategory;
  parsed: ParsedFeed;
  /** rss_guid values already stored for this organization. */
  existingKeys: Iterable<string>;
  now: Date;
  firstImport: boolean;
  /** The ETag from this fetch, when the server sent one. Defaults to the stored value. */
  etag?: string | null;
};

export type ImportPlan = {
  inserts: NewsItemInsert[];
  feedUpdate: FeedUpdate;
  /** Items the parser returned that were not imported (old, duplicate, or missing a title or link). */
  skipped: number;
};

/**
 * The slug for an imported item. news_items.slug is unique across the whole table and an RSS item
 * is never rendered at /news/[slug], so the headline-and-date slug ends with a short hash of the
 * organization and the dedupe key: the same headline on the same day, from this feed an hour later
 * or from another organization, gets a different slug instead of a failed or silently dropped
 * insert.
 */
export function importedSlug(orgId: string, key: string, title: string, publishedAt: Date): string {
  const hash = shortHash(`${orgId}|${key}`).slice(0, SLUG_HASH_LENGTH);
  return `${newsSlug(title, publishedAt)}-${hash}`;
}

function uniqueSlug(base: string, used: Set<string>): string {
  let slug = base;
  for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
  used.add(slug);
  return slug;
}

/** Plan the rows for a successful fetch and parse. */
export function planImport(input: PlanImportInput): ImportPlan {
  const { feed, primaryCategory, parsed, existingKeys, now, firstImport } = input;
  const candidates = itemsToImport(parsed.items, existingKeys, now, firstImport);
  const usedSlugs = new Set<string>();
  const inserts: NewsItemInsert[] = candidates.map(({ key, item }) => {
    const publishedAt = item.publishedAt ?? now;
    return {
      org_id: feed.org_id,
      slug: uniqueSlug(importedSlug(feed.org_id, key, item.title, publishedAt), usedSlugs),
      headline: item.title.trim(),
      excerpt: excerptFromText(item.summary),
      url: item.link as string,
      external: true,
      category: primaryCategory,
      source: 'rss',
      status: 'published',
      published_at: publishedAt.toISOString(),
      rss_guid: key,
    };
  });
  return {
    inserts,
    feedUpdate: {
      last_fetched_at: now.toISOString(),
      last_status: 'ok',
      etag: input.etag === undefined ? feed.etag : input.etag,
      error_count: 0,
    },
    skipped: parsed.items.length - inserts.length,
  };
}

/** The feed update for a 304 response: nothing changed, the failure streak resets. */
export function planNotModified(feed: FeedRecord, now: Date): FeedUpdate {
  return {
    last_fetched_at: now.toISOString(),
    last_status: 'not-modified',
    etag: feed.etag,
    error_count: 0,
  };
}

export type FailurePlan = {
  feedUpdate: FeedUpdate;
  /** The streak has reached PAUSE_AFTER_FAILURES. */
  paused: boolean;
  /** This is the run that paused the feed: email the member now, and only now. */
  justPaused: boolean;
};

/**
 * The feed update for a failed fetch or parse. `paused` is true once the streak has reached
 * PAUSE_AFTER_FAILURES; `justPaused` is true only on the run that pauses the feed, so the member
 * is emailed once however often the cron sees the feed afterwards. The cron skips feeds for which
 * isFeedPaused() is true. Saving the feed again from the dashboard resets error_count to 0 (and
 * should clear last_status), which is enough to start imports again.
 */
export function planFailure(feed: FeedRecord, message: string, now: Date): FailurePlan {
  const errorCount = Math.max(0, feed.error_count ?? 0) + 1;
  const paused = errorCount >= PAUSE_AFTER_FAILURES;
  const justPaused = paused && !isFeedPaused(feed);
  const reason = message.trim().replace(/\s+/g, ' ') || 'Unknown error';
  const status = `${paused ? 'paused' : 'error'}: ${reason}`.slice(0, STATUS_MAX_LENGTH);
  return {
    feedUpdate: {
      last_fetched_at: now.toISOString(),
      last_status: status,
      etag: feed.etag,
      error_count: errorCount,
    },
    paused,
    justPaused,
  };
}

/** True when a feed's last_status marks it paused. */
export function isPausedStatus(status: string | null | undefined): boolean {
  return typeof status === 'string' && status.startsWith('paused');
}

/**
 * True when the cron should skip a feed: its status says paused and its failure streak is still
 * at the limit. Resetting error_count alone, as the dashboard save does, resumes it.
 */
export function isFeedPaused(feed: Pick<FeedRecord, 'last_status' | 'error_count'>): boolean {
  return isPausedStatus(feed.last_status) && (feed.error_count ?? 0) >= PAUSE_AFTER_FAILURES;
}

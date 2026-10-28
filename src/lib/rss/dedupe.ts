// Dedupe keys and the import filter for feed items (SPEC 9): guid, else link, else a short hash
// of title plus date; items older than 90 days are skipped on a feed's first import.

import type { FeedItem } from './parse';

export const FIRST_IMPORT_WINDOW_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

export type ImportCandidate = { key: string; item: FeedItem };

/** A short, stable, dependency-free hash (two FNV-1a passes, 16 hex characters). */
export function shortHash(input: string): string {
  const pass = (offset: number): string => {
    let hash = offset;
    for (let i = 0; i < input.length; i++) {
      hash ^= input.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
  };
  return pass(0x811c9dc5) + pass(0x050c5d1f);
}

/** The value stored in news_items.rss_guid: guid, else link, else a hash of title and date. */
export function dedupeKey(item: Pick<FeedItem, 'guid' | 'link' | 'title' | 'publishedAt'>): string {
  const guid = item.guid?.trim();
  if (guid) return guid;
  const link = item.link?.trim();
  if (link) return link;
  const date =
    item.publishedAt && !Number.isNaN(item.publishedAt.getTime())
      ? item.publishedAt.toISOString()
      : '';
  return `hash:${shortHash(`${item.title.trim()}|${date}`)}`;
}

/**
 * Which parsed items to import. Skips items with no title or no link, keys already stored, and
 * duplicates within the batch (first one wins). On a feed's first import, items dated more than
 * 90 days before `now` are skipped; undated items are kept.
 */
export function itemsToImport(
  items: readonly FeedItem[],
  existingKeys: Iterable<string>,
  now: Date,
  firstImport: boolean,
): ImportCandidate[] {
  const existing = existingKeys instanceof Set ? existingKeys : new Set(existingKeys);
  const cutoff = now.getTime() - FIRST_IMPORT_WINDOW_DAYS * DAY_MS;
  const seen = new Set<string>();
  const candidates: ImportCandidate[] = [];
  for (const item of items) {
    if (!item.title.trim() || !item.link?.trim()) continue;
    if (firstImport && item.publishedAt && item.publishedAt.getTime() < cutoff) continue;
    const key = dedupeKey(item);
    if (existing.has(key) || seen.has(key)) continue;
    seen.add(key);
    candidates.push({ key, item });
  }
  return candidates;
}

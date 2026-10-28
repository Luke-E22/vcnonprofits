// Sitemap entries from the data layer's SitemapRecords (SPEC 3, 13 Phase 2). /sitemap.xml reads
// every public profile, published member or coalition story and published or adopted policy
// position in one call, data.listSitemapRecords() (src/app/sitemap.ts), and these helpers turn
// each list into entries under its own path, dated by the record's updated_at. Which records are
// public is the data layer's rule: no RSS item (it links out and has no page), no draft, no story
// an admin moderated and no profile the public cannot see.

import type { MetadataRoute } from 'next';
import type { SitemapRecord } from '@/lib/data';

function validDate(value: string | null | undefined): Date | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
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

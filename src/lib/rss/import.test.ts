import { describe, expect, it } from 'vitest';
import { newsSlug } from '@/lib/news/slug';
import {
  importedSlug,
  isFeedPaused,
  isPausedStatus,
  PAUSE_AFTER_FAILURES,
  planFailure,
  planImport,
  planNotModified,
  type FeedRecord,
} from './import';
import type { FeedItem, ParsedFeed } from './parse';

const NOW = new Date('2026-10-27T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

const feed: FeedRecord = {
  org_id: 'org-1',
  url: 'https://example.org/feed.xml',
  last_fetched_at: null,
  last_status: null,
  etag: '"stored"',
  error_count: 0,
};

function item(overrides: Partial<FeedItem> = {}): FeedItem {
  return {
    guid: 'g-1',
    link: 'https://example.org/one',
    title: 'Warehouse opens in Oxnard',
    summary: 'Tom & Jerry visit the floor.\n\nSecond paragraph.',
    publishedAt: new Date(NOW.getTime() - DAY),
    ...overrides,
  };
}

function parsed(items: FeedItem[]): ParsedFeed {
  return { title: 'Feed', format: 'rss', items };
}

describe('planImport', () => {
  it('returns news_items rows in the shape the cron inserts, for the feed organization', () => {
    const plan = planImport({
      feed,
      primaryCategory: 'Food, housing and crisis',
      parsed: parsed([
        item(),
        item({ guid: 'existing', link: 'https://example.org/two', title: 'Two' }),
      ]),
      existingKeys: ['existing'],
      now: NOW,
      firstImport: false,
      etag: '"fresh"',
    });
    expect(plan.inserts).toHaveLength(1);
    expect(plan.inserts[0]).toEqual({
      org_id: 'org-1',
      slug: importedSlug(
        'org-1',
        'g-1',
        'Warehouse opens in Oxnard',
        new Date(NOW.getTime() - DAY),
      ),
      headline: 'Warehouse opens in Oxnard',
      excerpt: 'Tom & Jerry visit the floor.',
      url: 'https://example.org/one',
      external: true,
      category: 'Food, housing and crisis',
      source: 'rss',
      status: 'published',
      published_at: new Date(NOW.getTime() - DAY).toISOString(),
      rss_guid: 'g-1',
    });
    expect(plan.feedUpdate).toEqual({
      last_fetched_at: NOW.toISOString(),
      last_status: 'ok',
      etag: '"fresh"',
      error_count: 0,
    });
    expect(plan.skipped).toBe(1);
  });

  it('keeps the stored etag when the response had none, and dates undated items at now', () => {
    const plan = planImport({
      feed,
      primaryCategory: 'Youth',
      parsed: parsed([item({ publishedAt: null })]),
      existingKeys: [],
      now: NOW,
      firstImport: true,
    });
    expect(plan.feedUpdate.etag).toBe('"stored"');
    expect(plan.inserts[0].published_at).toBe(NOW.toISOString());
    expect(plan.inserts[0].slug).toBe(
      importedSlug('org-1', 'g-1', 'Warehouse opens in Oxnard', NOW),
    );
  });

  it('applies the 90 day rule on a first import and uses the dedupe key as rss_guid', () => {
    const old = item({
      guid: null,
      link: 'https://example.org/old',
      publishedAt: new Date(NOW.getTime() - 100 * DAY),
    });
    const recent = item({ guid: null, link: 'https://example.org/recent' });
    const plan = planImport({
      feed,
      primaryCategory: 'Youth',
      parsed: parsed([old, recent]),
      existingKeys: [],
      now: NOW,
      firstImport: true,
    });
    expect(plan.inserts.map((row) => row.rss_guid)).toEqual(['https://example.org/recent']);
  });

  it('gives a repeated headline on the same day a different slug in a later run and for another organization', () => {
    const story = (guid: string, link: string) =>
      item({
        guid,
        link,
        title: 'Thanksgiving food drive',
        publishedAt: new Date('2026-11-20T18:00:00Z'),
      });
    const base = { primaryCategory: 'Youth' as const, now: NOW, firstImport: false };
    const first = planImport({
      ...base,
      feed,
      parsed: parsed([story('g1', 'https://example.org/1')]),
      existingKeys: [],
    });
    const later = planImport({
      ...base,
      feed,
      parsed: parsed([story('g1', 'https://example.org/1'), story('g2', 'https://example.org/2')]),
      existingKeys: ['g1'],
    });
    const other = planImport({
      ...base,
      feed: { ...feed, org_id: 'org-2' },
      parsed: parsed([story('g1', 'https://example.org/1')]),
      existingKeys: [],
    });
    const slugs = [first.inserts[0].slug, later.inserts[0].slug, other.inserts[0].slug];
    expect(new Set(slugs).size).toBe(3);
    for (const slug of slugs)
      expect(slug).toMatch(/^thanksgiving-food-drive-2026-11-20-[0-9a-f]{8}$/);
    expect(other.inserts[0].org_id).toBe('org-2');
  });

  it('makes slugs unique within the batch', () => {
    const plan = planImport({
      feed,
      primaryCategory: 'Youth',
      parsed: parsed([item({ guid: 'a' }), item({ guid: 'b', link: 'https://example.org/b' })]),
      existingKeys: [],
      now: NOW,
      firstImport: false,
    });
    expect(plan.inserts).toHaveLength(2);
    expect(plan.inserts[0].slug).not.toBe(plan.inserts[1].slug);
  });
});

describe('importedSlug', () => {
  it('is the headline-and-date slug plus a stable hash of the organization and key', () => {
    const date = new Date('2026-10-24T12:00:00Z');
    const headline = 'Food Share opens a second warehouse';
    const slug = importedSlug('org-1', 'k', headline, date);
    expect(slug.startsWith(`${newsSlug(headline, date)}-`)).toBe(true);
    expect(slug).toBe(importedSlug('org-1', 'k', headline, date));
    expect(slug).not.toBe(importedSlug('org-1', 'other', headline, date));
    expect(slug).not.toBe(importedSlug('org-2', 'k', headline, date));
  });
});

describe('planNotModified', () => {
  it('stamps the fetch time and resets the failure streak', () => {
    expect(planNotModified({ ...feed, error_count: 3 }, NOW)).toEqual({
      last_fetched_at: NOW.toISOString(),
      last_status: 'not-modified',
      etag: '"stored"',
      error_count: 0,
    });
  });
});

describe('planFailure', () => {
  it('increments error_count and records the message', () => {
    const result = planFailure({ ...feed, error_count: null }, 'HTTP 500', NOW);
    expect(result.paused).toBe(false);
    expect(result.justPaused).toBe(false);
    expect(result.feedUpdate).toEqual({
      last_fetched_at: NOW.toISOString(),
      last_status: 'error: HTTP 500',
      etag: '"stored"',
      error_count: 1,
    });
    expect(isPausedStatus(result.feedUpdate.last_status)).toBe(false);
  });

  it('pauses at 10 consecutive failures and not before', () => {
    const ninth = planFailure({ ...feed, error_count: PAUSE_AFTER_FAILURES - 2 }, 'HTTP 500', NOW);
    expect(ninth.paused).toBe(false);
    expect(ninth.feedUpdate.error_count).toBe(PAUSE_AFTER_FAILURES - 1);

    const tenth = planFailure(
      { ...feed, error_count: PAUSE_AFTER_FAILURES - 1 },
      'Timed out after 10 seconds',
      NOW,
    );
    expect(tenth.paused).toBe(true);
    expect(tenth.feedUpdate.error_count).toBe(PAUSE_AFTER_FAILURES);
    expect(tenth.feedUpdate.last_status).toBe('paused: Timed out after 10 seconds');
    expect(isPausedStatus(tenth.feedUpdate.last_status)).toBe(true);
  });

  it('reports justPaused on the run that pauses the feed and on no later failure', () => {
    const tenth = planFailure({ ...feed, error_count: PAUSE_AFTER_FAILURES - 1 }, 'HTTP 500', NOW);
    expect(tenth.justPaused).toBe(true);

    const afterTenth = { ...feed, ...tenth.feedUpdate };
    const eleventh = planFailure(afterTenth, 'HTTP 500', NOW);
    expect(eleventh.paused).toBe(true);
    expect(eleventh.justPaused).toBe(false);

    const twelfth = planFailure({ ...feed, ...eleventh.feedUpdate }, 'HTTP 500', NOW);
    expect(twelfth.paused).toBe(true);
    expect(twelfth.justPaused).toBe(false);
  });

  it('trims long messages to a status line', () => {
    const result = planFailure(feed, 'x'.repeat(500), NOW);
    expect(result.feedUpdate.last_status.length).toBeLessThanOrEqual(200);
  });
});

describe('isFeedPaused', () => {
  it('is true only while the status says paused and the streak is still at the limit', () => {
    expect(
      isFeedPaused({ last_status: 'paused: HTTP 500', error_count: PAUSE_AFTER_FAILURES }),
    ).toBe(true);
    expect(isFeedPaused({ last_status: 'paused: HTTP 500', error_count: 12 })).toBe(true);
    expect(isFeedPaused({ last_status: 'paused: HTTP 500', error_count: 0 })).toBe(false);
    expect(
      isFeedPaused({ last_status: 'error: HTTP 500', error_count: PAUSE_AFTER_FAILURES }),
    ).toBe(false);
    expect(isFeedPaused({ last_status: null, error_count: null })).toBe(false);
  });
});

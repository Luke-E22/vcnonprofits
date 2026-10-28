import { describe, expect, it } from 'vitest';
import { dedupeKey, itemsToImport, shortHash } from './dedupe';
import type { FeedItem } from './parse';

const NOW = new Date('2026-10-27T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

function item(overrides: Partial<FeedItem> = {}): FeedItem {
  return {
    guid: null,
    link: 'https://example.org/a',
    title: 'A story',
    summary: '',
    publishedAt: new Date(NOW.getTime() - DAY),
    ...overrides,
  };
}

describe('dedupeKey', () => {
  it('uses the guid, then the link, then a short hash of title and date', () => {
    expect(dedupeKey(item({ guid: ' g-1 ' }))).toBe('g-1');
    expect(dedupeKey(item({ guid: '' }))).toBe('https://example.org/a');
    const hashed = dedupeKey(item({ guid: null, link: null }));
    expect(hashed).toMatch(/^hash:[0-9a-f]{16}$/);
  });

  it('hashes stably and changes with the date', () => {
    const a = item({ guid: null, link: null, publishedAt: new Date('2026-01-01T00:00:00Z') });
    const b = item({ guid: null, link: null, publishedAt: new Date('2026-01-02T00:00:00Z') });
    expect(dedupeKey(a)).toBe(dedupeKey({ ...a }));
    expect(dedupeKey(a)).not.toBe(dedupeKey(b));
    expect(shortHash('x')).toBe(shortHash('x'));
    expect(shortHash('x')).not.toBe(shortHash('y'));
  });
});

describe('itemsToImport', () => {
  it('skips items older than 90 days only on the first import', () => {
    const old = item({
      link: 'https://example.org/old',
      publishedAt: new Date(NOW.getTime() - 91 * DAY),
    });
    const edge = item({
      link: 'https://example.org/edge',
      publishedAt: new Date(NOW.getTime() - 89 * DAY),
    });
    const first = itemsToImport([old, edge], [], NOW, true);
    expect(first.map((c) => c.item.link)).toEqual(['https://example.org/edge']);
    const later = itemsToImport([old, edge], [], NOW, false);
    expect(later).toHaveLength(2);
  });

  it('keeps undated items on the first import', () => {
    const undated = item({ publishedAt: null });
    expect(itemsToImport([undated], [], NOW, true)).toHaveLength(1);
  });

  it('skips keys that already exist, from a Set or an array', () => {
    const a = item({ guid: 'a' });
    const b = item({ guid: 'b', link: 'https://example.org/b' });
    expect(itemsToImport([a, b], new Set(['a']), NOW, false).map((c) => c.key)).toEqual(['b']);
    expect(itemsToImport([a, b], ['b'], NOW, false).map((c) => c.key)).toEqual(['a']);
  });

  it('dedupes within the batch, keeping the first', () => {
    const first = item({ guid: 'same', title: 'First' });
    const second = item({ guid: 'same', title: 'Second' });
    const result = itemsToImport([first, second], [], NOW, false);
    expect(result).toHaveLength(1);
    expect(result[0].item.title).toBe('First');
  });

  it('skips items with no title or no link', () => {
    expect(itemsToImport([item({ title: '  ' })], [], NOW, false)).toHaveLength(0);
    expect(itemsToImport([item({ link: null })], [], NOW, false)).toHaveLength(0);
    expect(itemsToImport([item({ link: '' })], [], NOW, false)).toHaveLength(0);
  });

  it('returns the key beside each item', () => {
    const result = itemsToImport([item({ guid: 'k' })], [], NOW, false);
    expect(result[0]).toEqual({ key: 'k', item: item({ guid: 'k' }) });
  });
});

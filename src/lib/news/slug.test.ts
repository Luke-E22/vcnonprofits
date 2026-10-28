import { describe, expect, it } from 'vitest';
import { kebab, newsSlug, NEWS_SLUG_HEADLINE_MAX } from './slug';

describe('newsSlug', () => {
  it('joins a kebab headline and the ISO date', () => {
    expect(newsSlug('Food Share opens a second warehouse', new Date('2026-10-24T12:00:00Z'))).toBe(
      'food-share-opens-a-second-warehouse-2026-10-24',
    );
  });

  it('folds diacritics and writes an ampersand as and', () => {
    expect(newsSlug('Café & Books: Grand opening', new Date('2026-01-02T00:00:00Z'))).toBe(
      'cafe-and-books-grand-opening-2026-01-02',
    );
  });

  it('caps the headline part at 60 characters on a word boundary', () => {
    const headline = Array.from({ length: 30 }, (_, i) => `word${i}`).join(' ');
    const slug = newsSlug(headline, new Date('2026-10-24T12:00:00Z'));
    const base = slug.replace(/-\d{4}-\d{2}-\d{2}$/, '');
    expect(base.length).toBeLessThanOrEqual(NEWS_SLUG_HEADLINE_MAX);
    expect(base.endsWith('-')).toBe(false);
    const uncapped = kebab(headline, Number.MAX_SAFE_INTEGER);
    expect(uncapped.length).toBeGreaterThan(NEWS_SLUG_HEADLINE_MAX);
    expect(uncapped.startsWith(base)).toBe(true);
    expect(uncapped[base.length]).toBe('-');
  });

  it('falls back to news for an empty headline', () => {
    expect(newsSlug('???', new Date('2026-10-24T12:00:00Z'))).toBe('news-2026-10-24');
  });

  it('uses the UTC calendar date', () => {
    expect(newsSlug('Late post', new Date('2026-10-24T23:30:00-07:00'))).toBe(
      'late-post-2026-10-25',
    );
  });
});

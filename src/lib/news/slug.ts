// Slugs for news_items: a kebab-case headline (at most 60 characters) plus the ISO date.

export const NEWS_SLUG_HEADLINE_MAX = 60;

/** Lower-case ASCII kebab text, cut at a hyphen so the slug never ends mid-word. */
export function kebab(text: string, max = NEWS_SLUG_HEADLINE_MAX): string {
  const ascii = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ');
  let slug = ascii.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (slug.length > max) {
    const window = slug.slice(0, max + 1);
    const lastHyphen = window.lastIndexOf('-');
    slug = (lastHyphen > 0 ? window.slice(0, lastHyphen) : slug.slice(0, max)).replace(/-+$/, '');
  }
  return slug;
}

/** "food-share-opens-a-second-warehouse-2026-10-24". The date is the UTC calendar date. */
export function newsSlug(headline: string, publishedAt: Date): string {
  const base = kebab(headline) || 'news';
  const date = Number.isNaN(publishedAt.getTime())
    ? 'undated'
    : publishedAt.toISOString().slice(0, 10);
  return `${base}-${date}`;
}

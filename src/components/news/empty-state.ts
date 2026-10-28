// What the News feed says when a page has no stories (SPEC 5.6). The advice follows what is set:
// past the last page it links back to the first, an unfiltered feed says nothing is published yet,
// and a filtered one names the filters to change and offers to clear them.

import { NEWS_PATH, hasNewsFilters, newsHref, type NewsFilters } from './filters';

export interface NewsEmptyStateCopy {
  title: string;
  body: string;
  action?: { label: string; href: string };
}

export function newsEmptyState(filters: NewsFilters, page: number): NewsEmptyStateCopy {
  if (page > 1) {
    return {
      title: 'No stories on this page',
      body: 'This page is past the end of the feed.',
      action: { label: 'Go to the first page', href: newsHref(filters, 1) },
    };
  }

  if (!hasNewsFilters(filters)) {
    return {
      title: 'No stories yet',
      body: 'Stories from member organizations and the coalition appear here as they are published.',
    };
  }

  const nouns = [filters.category ? 'category' : null, filters.city ? 'city' : null].filter(
    (noun): noun is string => noun !== null,
  );
  const another = nouns.length > 0 ? `another ${nouns.join(' or ')}` : null;
  const body = filters.coalitionOnly
    ? another
      ? `Try ${another} or turn off Coalition only.`
      : 'Turn off Coalition only to see stories from member organizations.'
    : `Try ${another}.`;

  return {
    title: 'No stories match',
    body,
    action: { label: 'Clear filters', href: NEWS_PATH },
  };
}

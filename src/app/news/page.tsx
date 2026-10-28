// /news: the county feed (SPEC 5.6). One column of NewsItem rows at prose width, filtered by
// category, city and "Coalition only" through the URL, 30 to a page with real pagination. The
// city filter is a city option (one of the ten cities or Unincorporated Ventura County) and goes
// to the data layer as it is: listNews reads it as every place the option covers
// (placesForCityOption in src/data/cities.ts) and returns one ranked, paged result. The data layer
// also leaves out a story an admin moderated and a member or imported story whose organization
// the public cannot see, so nothing here filters again.

import type { Metadata } from 'next';
import { Rss } from 'lucide-react';
import { EmptyState, PageHeader, Pagination } from '@/components/content';
import { Notice } from '@/components/form';
import { NewsFilters, NewsList, newsEmptyState } from '@/components/news';
import { newsHref, parseNewsSearchParams, type SearchParamsInput } from '@/components/news/filters';
import { Container, Section } from '@/components/site';
import { data, isPreviewMode } from '@/lib/data';

import { FEED_DESCRIPTION } from './feed.xml/news-feed';

// The page and its RSS channel describe the feed in one sentence, so the two cannot drift apart.
const LEAD = FEED_DESCRIPTION;

export const metadata: Metadata = {
  title: 'News',
  description: LEAD,
  alternates: {
    canonical: '/news',
    types: {
      'application/rss+xml': [{ url: '/news/feed.xml', title: 'Ventura County Nonprofits News' }],
    },
  },
};

interface NewsPageProps {
  searchParams: Promise<SearchParamsInput>;
}

export default async function NewsPage({ searchParams }: NewsPageProps) {
  const { page, ...filters } = parseNewsSearchParams(await searchParams);
  const result = await data.listNews({ ...filters, page });
  const totalPages = Math.max(1, Math.ceil(result.total / result.perPage));
  const empty = newsEmptyState(filters, page);

  return (
    <>
      <PageHeader title="News" lead={LEAD}>
        {/* A plain anchor: the feed is a route handler, not a page the client router can render. */}
        <a className="vcn-btn vcn-btn-quiet" href="/news/feed.xml" type="application/rss+xml">
          <Rss size={16} strokeWidth={1.75} aria-hidden="true" focusable="false" />
          Subscribe by RSS
        </a>
      </PageHeader>

      <Section className="pt-0 md:pt-0">
        <Container className="flex flex-col gap-space-6">
          {isPreviewMode() ? (
            <Notice title="Preview mode" className="max-w-(--prose-max)">
              These are sample stories. No member published them.
            </Notice>
          ) : null}

          <NewsFilters filters={filters} />

          <div>
            <h2 className="sr-only">Stories</h2>
            {result.items.length > 0 ? (
              <NewsList items={result.items} />
            ) : (
              <EmptyState
                className="max-w-(--prose-max)"
                title={empty.title}
                body={empty.body}
                action={empty.action}
              />
            )}
          </div>

          <Pagination
            page={page}
            totalPages={totalPages}
            hrefFor={(target) => newsHref(filters, target)}
            label="News pages"
            className="justify-start"
          />
        </Container>
      </Section>
    </>
  );
}

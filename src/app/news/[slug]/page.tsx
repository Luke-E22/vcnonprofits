// /news/[slug]: one member or coalition story (SPEC 3, 5.6). The data layer decides which stories
// have a public page: getNewsBySlug returns null for an RSS item (it opens the member's own site
// from the feed), a draft, a scheduled story, a story an admin moderated, and a member story whose
// organization the public cannot see (an IRS status that is not active, or an admin hide or
// merge). Each is a 404 like a missing slug. A story is credited to the coalition only when it is
// the coalition's own (src/components/news/source.ts), so a member story that comes back with no
// organization is a 404 too, never shown under the coalition's name. readStory (./story.ts) holds
// that rule for the page and for its Open Graph image (./opengraph-image.tsx), which draws the
// headline; the openGraph object below leaves images unset so Next attaches that image.

import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { Markdown } from '@/components/content';
import { NewsList } from '@/components/news';
import { Container, Section } from '@/components/site';
import { Button, Tag } from '@/components/ui';
import { site } from '@/config/site';
import { data } from '@/lib/data';
import { formatDateLong } from '@/lib/data/format';
import type { NewsItemWithOrg } from '@/lib/data/types';

import { readStory, type Story } from './story';

/** How many other stories the "More from" list shows. */
const MORE_LIMIT = 5;

/**
 * The source line's profile link stays one 26px line of body-strong, so the metadata row stays
 * compact. An invisible ::before box centered on the link, at least 44px each way, is its touch
 * target (BRAND.md Accessibility), as button.vcn-tag does for filter chips in ui.css. Nothing else
 * in the row is interactive, so the 9px it reaches past the line covers no other target.
 */
const SOURCE_LINK_CLASS =
  't-body-strong relative before:absolute before:top-1/2 before:left-1/2 before:h-11 before:w-full before:min-w-11 before:-translate-x-1/2 before:-translate-y-1/2';

interface StoryPageProps {
  params: Promise<{ slug: string }>;
}

/** One read per request, shared by generateMetadata and the page. */
const getStory = cache(readStory);

/** Up to five other published stories from the same organization, or from the coalition. */
async function moreStories(item: NewsItemWithOrg): Promise<NewsItemWithOrg[]> {
  const others =
    item.source === 'coalition'
      ? (await data.listNews({ coalitionOnly: true, page: 1, perPage: MORE_LIMIT + 1 })).items
      : item.org_id
        ? await data.listNewsForOrganization(item.org_id, MORE_LIMIT + 1)
        : [];
  return others.filter((other) => other.id !== item.id).slice(0, MORE_LIMIT);
}

export async function generateMetadata({ params }: StoryPageProps): Promise<Metadata> {
  const { slug } = await params;
  const story = await getStory(slug);
  if (!story) return { title: 'Story not found' };
  const { item } = story;
  const description = item.excerpt ?? undefined;
  return {
    title: item.headline,
    description,
    alternates: { canonical: `/news/${item.slug}` },
    openGraph: {
      type: 'article',
      title: item.headline,
      description,
      url: `/news/${item.slug}`,
      siteName: site.name,
      publishedTime: item.published_at ?? undefined,
      section: item.category ?? undefined,
    },
  };
}

/** NewsArticle structured data. The JSON is escaped so a headline can never close the script tag. */
function articleJsonLd({ item, sourceName, profileSlug }: Story): string {
  const base = site.url.replace(/\/+$/, '');
  const json = {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: item.headline,
    description: item.excerpt ?? undefined,
    datePublished: item.published_at ?? undefined,
    url: `${base}/news/${item.slug}`,
    author: {
      '@type': 'Organization',
      name: sourceName,
      url: profileSlug ? `${base}/directory/${profileSlug}` : base,
    },
    publisher: { '@type': 'Organization', name: site.name, url: base },
  };
  return JSON.stringify(json).replace(/</g, '\\u003c');
}

export default async function StoryPage({ params }: StoryPageProps) {
  const { slug } = await params;
  const story = await getStory(slug);
  if (!story) notFound();

  const { item, sourceName, profileSlug } = story;
  const more = await moreStories(item);
  const date = formatDateLong(item.published_at);
  const body = item.body?.trim() || item.excerpt?.trim() || '';

  return (
    <Section>
      <Container>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: articleJsonLd(story) }}
        />
        <article className="vcn-prose">
          <div className="t-body-sm flex flex-wrap items-center gap-x-space-3 gap-y-space-2 text-ink-muted">
            {profileSlug ? (
              <Link className={SOURCE_LINK_CLASS} href={`/directory/${profileSlug}`}>
                {sourceName}
              </Link>
            ) : (
              <span className="t-body-strong text-ink">{sourceName}</span>
            )}
            {date && item.published_at ? <time dateTime={item.published_at}>{date}</time> : null}
            {item.category ? <Tag>{item.category}</Tag> : null}
          </div>
          <h1 className="t-display mt-space-4 text-ink">{item.headline}</h1>
          {body ? <Markdown className="mt-space-6">{body}</Markdown> : null}
        </article>

        {more.length > 0 ? (
          <section
            aria-labelledby="more-from"
            className="mt-space-8 max-w-(--prose-max) border-t border-line pt-space-6"
          >
            <h2 id="more-from" className="t-heading-2 text-ink">
              More from {sourceName}
            </h2>
            <NewsList items={more} className="mt-space-3" />
          </section>
        ) : null}

        <div className="mt-space-7">
          <Button variant="quiet" href="/news">
            All news
          </Button>
        </div>
      </Container>
    </Section>
  );
}

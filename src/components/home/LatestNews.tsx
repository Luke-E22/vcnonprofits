import { NewsItem, Button } from '@/components/ui';
import { newsToItemProps } from '@/lib/data/format';
import type { NewsItemWithOrg } from '@/lib/data/types';
import { Container, Section } from '@/components/site';

/**
 * The three latest stories on the home page (SPEC 5.1) as NewsItem cards. Coalition
 * announcements keep their featured look. Renders nothing when there are no stories.
 */
export interface LatestNewsProps {
  items: readonly NewsItemWithOrg[];
}

export const LATEST_NEWS_HEADING_ID = 'latest-news-heading';

export function LatestNews({ items }: LatestNewsProps) {
  if (items.length === 0) return null;
  return (
    <Section aria-labelledby={LATEST_NEWS_HEADING_ID}>
      <Container>
        <div className="flex flex-wrap items-end justify-between gap-space-3">
          <h2 id={LATEST_NEWS_HEADING_ID} className="t-heading-1">
            Latest from News
          </h2>
          <Button href="/news" variant="quiet" icon="arrow">
            All news
          </Button>
        </div>
        <ul className="mt-space-6 grid gap-space-5 md:grid-cols-3">
          {items.map((item) => (
            <li key={item.id} className="flex [&>.vcn-news]:flex-1">
              <NewsItem {...newsToItemProps(item)} card />
            </li>
          ))}
        </ul>
      </Container>
    </Section>
  );
}

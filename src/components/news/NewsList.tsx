// A single column of NewsItem rows at prose width (SPEC 5.6, BRAND layout). RSS items open the
// source in a new tab, member and coalition stories link to /news/[slug], and coalition
// announcements carry the gold rule: all of that comes from newsToItemProps. A story whose
// organization the public cannot see is left out, so it never shows under the coalition's name.

import { NewsItem } from '@/components/ui';
import { newsToItemProps } from '@/lib/data/format';
import type { NewsItemWithOrg } from '@/lib/data/types';

import { withVisibleSource } from './source';

export interface NewsListProps {
  items: readonly NewsItemWithOrg[];
  className?: string;
}

export function NewsList({ items, className }: NewsListProps) {
  return (
    <div className={className ? `vcn-news-list ${className}` : 'vcn-news-list'}>
      {withVisibleSource(items).map((item) => (
        <NewsItem key={item.id} {...newsToItemProps(item)} />
      ))}
    </div>
  );
}

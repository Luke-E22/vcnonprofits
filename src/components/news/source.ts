// Whose name a News story goes out under (SPEC 5.6, 12). A coalition announcement is the
// coalition's own. A member story or an imported RSS item goes out under its organization, and
// only while the public can see that organization: row level security hides a profile whose IRS
// status is not active, so its stories come back with org_id set and no organization. Those are
// left out of the feed, the RSS output and the story pages, never shown under the coalition's name.

import type { NewsItemWithOrg } from '@/lib/data/types';

type SourceFields = Pick<NewsItemWithOrg, 'source' | 'organization'>;

/** True for a coalition item, or a story whose organization the public can see. */
export function hasVisibleSource(item: SourceFields): boolean {
  return item.source === 'coalition' || item.organization !== null;
}

/** The stories that can be shown under their own source, in the order given. */
export function withVisibleSource<T extends SourceFields>(items: readonly T[]): T[] {
  return items.filter(hasVisibleSource);
}

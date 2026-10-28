// Whose name a News story goes out under (SPEC 5.6, 12). A coalition announcement is the
// coalition's own. A member story or an imported RSS item goes out under its organization.
//
// Which stories the public may see is the data layer's rule, not this file's: every public News
// read leaves out a story an admin moderated, and a member or imported story whose organization
// the public cannot see (an IRS status that is not active, or an admin hide or merge). This only
// names the source, the way newsToItemProps does on the cards, and never falls back to the
// coalition's name for a story that is not the coalition's.

import { site } from '@/config/site';
import type { NewsItemWithOrg } from '@/lib/data/types';

type SourceFields = Pick<NewsItemWithOrg, 'source' | 'organization'>;

/** The coalition's name for its own announcements, else the organization's, else null. */
export function newsSourceName(item: SourceFields): string | null {
  if (item.source === 'coalition') return site.name;
  return item.organization?.name ?? null;
}

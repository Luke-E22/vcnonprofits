// The story behind /news/[slug] and its Open Graph image (SPEC 3, 5.6). The data layer decides
// which stories have a public page: getNewsBySlug returns null for an RSS item, a draft, a
// scheduled story, a story an admin moderated, and a member story whose organization the public
// cannot see. A story is credited to the coalition only when it is the coalition's own
// (src/components/news/source.ts), so a member story that comes back with no organization has no
// page either. The page and the image read through this one function so they always agree.

import { newsSourceName } from '@/components/news/source';
import { data } from '@/lib/data';
import type { NewsItemWithOrg } from '@/lib/data/types';

export interface Story {
  item: NewsItemWithOrg;
  /** Who the story goes out under: the coalition for its own announcements, else the organization. */
  sourceName: string;
  /** The profile the source line links to. Null for a coalition announcement. */
  profileSlug: string | null;
}

/** The story with a page at /news/{slug}, or null when the page is a 404. */
export async function readStory(slug: string): Promise<Story | null> {
  const item = await data.getNewsBySlug(slug);
  if (!item) return null;
  const sourceName = newsSourceName(item);
  if (!sourceName) return null;
  const profileSlug = item.source === 'coalition' ? null : (item.organization?.slug ?? null);
  return { item, sourceName, profileSlug };
}

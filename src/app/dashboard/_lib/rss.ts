// The RSS tab's status line: rss_feeds.last_status as the hourly import writes it
// (src/lib/rss/import.ts: ok, not-modified, error: ..., paused: ...), in plain words, and whether
// the hourly import takes the organization's feed at all. Pure.

import { PAUSE_AFTER_FAILURES, isFeedPaused } from '@/lib/rss/import';
import { postingAllowed, type MembershipStanding } from '@/lib/stripe/featured';

/** The rss_feeds columns the tab reads. */
export type FeedRow = {
  id: string;
  url: string;
  last_fetched_at: string | null;
  last_status: string | null;
  error_count: number;
};

export const FEED_COLUMNS = 'id, url, last_fetched_at, last_status, error_count';

export interface ImportStoppedNotice {
  title: string;
  body: string;
  /** True when the Membership tab is where it gets fixed. */
  aboutMembership: boolean;
}

/** Said after a feed is saved while the hourly import takes it. */
export const FEED_SAVED_MESSAGE =
  'Your feed is saved. We check it every hour and add new stories to News.';

/**
 * Why the hourly import skips this organization's feed, or null while it takes it. The cron
 * (src/app/api/cron/rss/import-feeds.ts) imports a feed only when the profile is public
 * (irs_status active) and the membership is in good standing: RSS import is a membership benefit
 * (SPEC 8.1) and new imports stop when a membership lapses (SPEC 9).
 */
export function importStoppedNotice(
  membership: MembershipStanding | null | undefined,
  irsStatus: string | null | undefined,
  now: Date = new Date(),
): ImportStoppedNotice | null {
  if (!membership) {
    return {
      title: 'Imports need a membership in good standing.',
      body: 'Nothing from your feed reaches News until your organization joins. Join from the Membership tab and the next hourly check takes your feed.',
      aboutMembership: true,
    };
  }
  if (!postingAllowed(membership, now)) {
    if (membership.status === 'canceled') {
      return {
        title: 'Your membership has ended, so new stories are not imported.',
        body: 'Stories already imported stay on News. Join again from the Membership tab and imports start again.',
        aboutMembership: true,
      };
    }
    if (membership.status === 'past_due') {
      return {
        title: 'Imports are paused because your last payment failed more than 14 days ago.',
        body: 'Stories already imported stay on News. Update your card from the Membership tab and imports start again.',
        aboutMembership: true,
      };
    }
    return {
      title: 'Imports are paused because your membership is not in good standing.',
      body: 'Stories already imported stay on News. See the Membership tab.',
      aboutMembership: true,
    };
  }
  if (irsStatus !== 'active') {
    return {
      title: 'Imports are paused while your profile is hidden from the Directory.',
      body: 'The latest IRS file does not list your organization as active. Stories already imported stay on News.',
      aboutMembership: false,
    };
  }
  return null;
}

/**
 * The last import, in plain words. importing is false when importStoppedNotice found a reason the
 * hourly import skips the feed, so the line never promises a check that will not run.
 */
export function feedStatusText(feed: FeedRow, importing = true): string {
  const status = feed.last_status ?? '';
  if (!importing && !isFeedPaused(feed)) {
    return feed.last_fetched_at
      ? 'Imports are stopped, as the notice above explains. Stories already imported stay on News.'
      : 'Not checked yet. Imports are stopped, as the notice above explains.';
  }
  if (!feed.last_fetched_at && !status) {
    return 'Not checked yet. The import runs every hour.';
  }
  if (status === 'ok') return 'The last check worked. New stories, if any, are on News.';
  if (status === 'not-modified') return 'The last check worked. There was nothing new.';
  const reason = status.replace(/^(paused|error):\s*/, '');
  if (isFeedPaused(feed)) {
    return `Paused after ${PAUSE_AFTER_FAILURES} failed checks in a row. The last error: ${reason}.`;
  }
  if (status.startsWith('error') || status.startsWith('paused')) {
    const count = feed.error_count;
    return `The last check failed: ${reason}. ${count} failed ${count === 1 ? 'check' : 'checks'} in a row; imports pause after ${PAUSE_AFTER_FAILURES}.`;
  }
  return 'Waiting for the next check.';
}

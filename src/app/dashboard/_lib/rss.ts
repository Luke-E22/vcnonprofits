// The RSS tab's status line: rss_feeds.last_status as the hourly import writes it
// (src/lib/rss/import.ts: ok, not-modified, error: ..., paused: ...), in plain words, and whether
// the hourly import takes the organization's feed at all. Pure.

import { PAUSE_AFTER_FAILURES, isFeedPaused } from '@/lib/rss/import';
import { postingAllowed, type MembershipStanding } from '@/lib/stripe/featured';

import { hiddenProfileReason, type ProfileVisibility } from './visibility';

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
 * (src/app/api/cron/rss/import-feeds.ts) imports a feed only when the profile is public and the
 * membership is in good standing: RSS import is a membership benefit (SPEC 8.1) and new imports
 * stop when a membership lapses (SPEC 9). An admin hide counts as hidden here as well as an IRS
 * status (profileVisibility), because News leaves out a hidden organization's stories, imported
 * ones included, whichever hid it.
 */
export function importStoppedNotice(
  membership: MembershipStanding | null | undefined,
  visibility: ProfileVisibility,
  now: Date = new Date(),
): ImportStoppedNotice | null {
  const hiddenReason = hiddenProfileReason(visibility);
  // A membership reason is named first, but when the profile is hidden too the body says so:
  // stories already imported are off News, not on it, and fixing the membership alone does not
  // start imports again.
  const hiddenLine = hiddenReason
    ? `${hiddenReason} Your stories, imported ones included, stay off News while the profile is hidden.`
    : null;
  const storiesLine = hiddenLine ?? 'Stories already imported stay on News.';
  const restart = hiddenLine
    ? 'imports start again once the profile is public'
    : 'imports start again';
  if (!membership) {
    return {
      title: 'Imports need a membership in good standing.',
      body: hiddenLine
        ? `Nothing from your feed reaches News until your organization joins and the profile is public. ${hiddenLine}`
        : 'Nothing from your feed reaches News until your organization joins. Join from the Membership tab and the next hourly check takes your feed.',
      aboutMembership: true,
    };
  }
  if (!postingAllowed(membership, now)) {
    if (membership.status === 'canceled') {
      return {
        title: 'Your membership has ended, so new stories are not imported.',
        body: `${storiesLine} Join again from the Membership tab and ${restart}.`,
        aboutMembership: true,
      };
    }
    if (membership.status === 'past_due') {
      return {
        title: 'Imports are paused because your last payment failed more than 14 days ago.',
        body: `${storiesLine} Update your card from the Membership tab and ${restart}.`,
        aboutMembership: true,
      };
    }
    return {
      title: 'Imports are paused because your membership is not in good standing.',
      body: `${storiesLine} See the Membership tab.`,
      aboutMembership: true,
    };
  }
  if (hiddenLine) {
    return {
      title: 'Imports are paused while your profile is hidden from the Directory.',
      body: hiddenLine,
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
    // The notice says what happens to stories already imported, which depends on the reason.
    return feed.last_fetched_at
      ? 'Imports are stopped, as the notice above explains.'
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

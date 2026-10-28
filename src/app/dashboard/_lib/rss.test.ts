import { describe, expect, it } from 'vitest';

import { feedStatusText, importStoppedNotice, type FeedRow } from './rss';

const NOW = new Date('2026-10-28T19:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

function membership(status: string, changedDaysAgo = 100) {
  return {
    status,
    featured_addon: false,
    status_changed_at: new Date(NOW.getTime() - changedDaysAgo * DAY).toISOString(),
  };
}

function feed(overrides: Partial<FeedRow> = {}): FeedRow {
  return {
    id: 'feed',
    url: 'https://foodshare.example.org/feed',
    last_fetched_at: null,
    last_status: null,
    error_count: 0,
    ...overrides,
  };
}

describe('importStoppedNotice', () => {
  it('is null while the hourly import takes the feed', () => {
    expect(importStoppedNotice(membership('active'), 'active', NOW)).toBeNull();
    expect(importStoppedNotice(membership('comped'), 'active', NOW)).toBeNull();
    // Inside the 14 day grace the import still runs, as the cron's postingAllowed says.
    expect(importStoppedNotice(membership('past_due', 3), 'active', NOW)).toBeNull();
  });

  it('says why the import skips the feed, in the order a member can fix it', () => {
    expect(importStoppedNotice(null, 'active', NOW)?.title).toBe(
      'Imports need a membership in good standing.',
    );
    expect(importStoppedNotice(membership('canceled'), 'active', NOW)?.title).toBe(
      'Your membership has ended, so new stories are not imported.',
    );
    expect(importStoppedNotice(membership('past_due', 20), 'active', NOW)?.title).toBe(
      'Imports are paused because your last payment failed more than 14 days ago.',
    );
    const hidden = importStoppedNotice(membership('active'), 'revoked', NOW);
    expect(hidden).toMatchObject({
      title: 'Imports are paused while your profile is hidden from the Directory.',
      aboutMembership: false,
    });
    expect(importStoppedNotice(membership('active'), 'unknown', NOW)).not.toBeNull();
  });
});

describe('feedStatusText', () => {
  it('promises the hourly check only while imports run', () => {
    expect(feedStatusText(feed())).toBe('Not checked yet. The import runs every hour.');
    expect(feedStatusText(feed(), false)).toBe(
      'Not checked yet. Imports are stopped, as the notice above explains.',
    );
    expect(
      feedStatusText(feed({ last_fetched_at: '2026-10-01T00:00:00Z', last_status: 'ok' }), false),
    ).toBe(
      'Imports are stopped, as the notice above explains. Stories already imported stay on News.',
    );
  });

  it('still reports a paused feed when imports are stopped', () => {
    const paused = feed({
      last_fetched_at: '2026-10-01T00:00:00Z',
      last_status: 'paused: HTTP 404',
      error_count: 10,
    });
    expect(feedStatusText(paused, false)).toMatch(/^Paused after 10 failed checks in a row\./);
  });
});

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
    expect(importStoppedNotice(membership('active'), 'public', NOW)).toBeNull();
    expect(importStoppedNotice(membership('comped'), 'public', NOW)).toBeNull();
    // Inside the 14 day grace the import still runs, as the cron's postingAllowed says.
    expect(importStoppedNotice(membership('past_due', 3), 'public', NOW)).toBeNull();
  });

  it('says why the import skips the feed, in the order a member can fix it', () => {
    expect(importStoppedNotice(null, 'public', NOW)?.title).toBe(
      'Imports need a membership in good standing.',
    );
    expect(importStoppedNotice(membership('canceled'), 'public', NOW)?.title).toBe(
      'Your membership has ended, so new stories are not imported.',
    );
    expect(importStoppedNotice(membership('past_due', 20), 'public', NOW)?.title).toBe(
      'Imports are paused because your last payment failed more than 14 days ago.',
    );
    const hidden = importStoppedNotice(membership('active'), 'irs_hidden', NOW);
    expect(hidden).toEqual({
      title: 'Imports are paused while your profile is hidden from the Directory.',
      body: 'The latest IRS file does not list your organization as active. Your stories, imported ones included, stay off News while the profile is hidden.',
      aboutMembership: false,
    });
  });

  it('says the coalition hid the profile when an admin did', () => {
    expect(importStoppedNotice(membership('active'), 'admin_hidden', NOW)).toEqual({
      title: 'Imports are paused while your profile is hidden from the Directory.',
      body: 'The coalition has hidden your profile. Your stories, imported ones included, stay off News while the profile is hidden.',
      aboutMembership: false,
    });
    // A lapsed membership is named first, because the member can fix it.
    expect(importStoppedNotice(null, 'admin_hidden', NOW)?.aboutMembership).toBe(true);
  });

  it('never says imported stories stay on News while the profile is hidden', () => {
    const lapsed = [null, membership('canceled'), membership('past_due', 20)];
    for (const visibility of ['irs_hidden', 'admin_hidden'] as const) {
      for (const row of lapsed) {
        const notice = importStoppedNotice(row, visibility, NOW);
        expect(notice?.aboutMembership).toBe(true);
        expect(notice?.body).not.toMatch(/stay on News/);
        expect(notice?.body).toMatch(/stay off News while the profile is hidden\./);
        expect(notice?.body).not.toMatch(/next hourly check/);
      }
    }
    expect(importStoppedNotice(membership('canceled'), 'admin_hidden', NOW)?.body).toBe(
      'The coalition has hidden your profile. Your stories, imported ones included, stay off News while the profile is hidden. Join again from the Membership tab and imports start again once the profile is public.',
    );
  });

  it('says imported stories stay on News when only the membership lapsed', () => {
    expect(importStoppedNotice(membership('canceled'), 'public', NOW)?.body).toBe(
      'Stories already imported stay on News. Join again from the Membership tab and imports start again.',
    );
    expect(importStoppedNotice(null, 'public', NOW)?.body).toBe(
      'Nothing from your feed reaches News until your organization joins. Join from the Membership tab and the next hourly check takes your feed.',
    );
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
    ).toBe('Imports are stopped, as the notice above explains.');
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

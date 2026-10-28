import { describe, expect, it } from 'vitest';

import {
  EXCERPT_PREVIEW_EMPTY,
  MODERATED_STATUS,
  SCHEDULE_PAST_ERROR,
  SCHEDULE_REQUIRED_ERROR,
  SCHEDULE_TOO_FAR_ERROR,
  excerptPreview,
  formatDateTimeCard,
  newsStatusLabel,
  quotaReachedMessage,
  quotaStatus,
  resolvePublishTime,
  toDateTimeLocal,
  zonedDateTimeToUtc,
} from './news';

describe('quotaStatus', () => {
  it('says the exact SPEC 5.11 sentence and disables posting when the quota is used', () => {
    expect(quotaReachedMessage(12)).toBe(
      'You have used your 12 posts for this year. Upgrade to post more.',
    );
    expect(quotaStatus(12, 12)).toEqual({
      line: '12 of 12 posts used this membership year.',
      reached: true,
      blockedMessage: 'You have used your 12 posts for this year. Upgrade to post more.',
    });
    expect(quotaStatus(5, 4).reached).toBe(true);
    expect(quotaStatus(4, 4).blockedMessage).toBe(
      'You have used your 4 posts for this year. Upgrade to post more.',
    );
  });

  it('counts down while posts are left', () => {
    expect(quotaStatus(3, 12)).toEqual({
      line: '3 of 12 posts used this membership year. 9 left.',
      reached: false,
      blockedMessage: null,
    });
    expect(quotaStatus(0, 52).line).toBe('0 of 52 posts used this membership year. 52 left.');
  });

  it('reads a null limit as unlimited', () => {
    expect(quotaStatus(40, null)).toEqual({
      line: 'Unlimited posts',
      reached: false,
      blockedMessage: null,
    });
  });

  it('leaves posting open when the count could not be read', () => {
    const status = quotaStatus(null, 4);
    expect(status.reached).toBe(false);
    expect(status.line).toBe('4 posts a year. We could not read how many you have used.');
  });
});

describe('excerptPreview', () => {
  it('shows the first paragraph as plain text', () => {
    expect(
      excerptPreview(
        '# Big news\n\nWe opened a **second** [warehouse](https://example.org).\n\nMore.',
      ),
    ).toBe('We opened a second warehouse.');
  });

  it('trims to 240 characters at a word', () => {
    const preview = excerptPreview(`${'word '.repeat(80)}end`);
    expect(preview.length).toBeLessThanOrEqual(240);
    expect(preview.endsWith('…')).toBe(true);
  });

  it('is empty until there is a paragraph, and the form says so', () => {
    expect(excerptPreview('')).toBe('');
    expect(excerptPreview('## Only a heading')).toBe('');
    expect(EXCERPT_PREVIEW_EMPTY).toBe(
      'Your excerpt appears here once the story has a first paragraph.',
    );
  });
});

describe('schedule times in the county', () => {
  it('reads a datetime-local value as Pacific time, standard and daylight', () => {
    expect(zonedDateTimeToUtc('2026-11-02T09:00')?.toISOString()).toBe('2026-11-02T17:00:00.000Z');
    expect(zonedDateTimeToUtc('2026-07-01T09:00')?.toISOString()).toBe('2026-07-01T16:00:00.000Z');
    expect(zonedDateTimeToUtc('2026-12-31T23:30:15')?.toISOString()).toBe(
      '2027-01-01T07:30:15.000Z',
    );
  });

  it('refuses malformed and impossible values', () => {
    expect(zonedDateTimeToUtc('tomorrow')).toBeNull();
    expect(zonedDateTimeToUtc('2026-02-30T09:00')).toBeNull();
    expect(zonedDateTimeToUtc('2026-11-02T25:00')).toBeNull();
  });

  it('writes an instant back as a datetime-local value', () => {
    expect(toDateTimeLocal(new Date('2026-10-28T19:05:42Z'))).toBe('2026-10-28T12:05');
    expect(toDateTimeLocal(new Date('2026-12-01T08:00:00Z'))).toBe('2026-12-01T00:00');
  });

  it('formats a date and time for the list', () => {
    expect(formatDateTimeCard('2026-11-02T17:00:00Z')).toBe('Nov 2, 2026, 9:00 AM');
    expect(formatDateTimeCard(null)).toBe('');
  });
});

describe('resolvePublishTime', () => {
  const now = new Date('2026-10-28T19:00:00Z');

  it('publishes now, saves a draft with no date, or schedules in the future', () => {
    expect(resolvePublishTime('now', null, now)).toEqual({
      ok: true,
      status: 'published',
      publishedAt: now,
    });
    expect(resolvePublishTime('draft', '2026-11-02T09:00', now)).toEqual({
      ok: true,
      status: 'draft',
      publishedAt: null,
    });
    const scheduled = resolvePublishTime('schedule', '2026-11-02T09:00', now);
    expect(scheduled).toEqual({
      ok: true,
      status: 'published',
      publishedAt: new Date('2026-11-02T17:00:00Z'),
    });
  });

  it('needs a time, in the future, within a year', () => {
    expect(resolvePublishTime('schedule', null, now)).toEqual({
      ok: false,
      field: 'schedule_at',
      message: SCHEDULE_REQUIRED_ERROR,
    });
    expect(resolvePublishTime('schedule', '2026-10-28T11:59', now)).toMatchObject({
      ok: false,
      message: SCHEDULE_PAST_ERROR,
    });
    expect(resolvePublishTime('schedule', '2028-01-01T09:00', now)).toMatchObject({
      ok: false,
      message: SCHEDULE_TOO_FAR_ERROR,
    });
  });
});

describe('newsStatusLabel', () => {
  const now = new Date('2026-10-28T19:00:00Z');
  it('names each status in plain words', () => {
    expect(newsStatusLabel({ status: 'draft', published_at: null }, now)).toBe('Draft');
    expect(newsStatusLabel({ status: 'hidden', published_at: '2026-10-01T00:00:00Z' }, now)).toBe(
      'Hidden',
    );
    expect(
      newsStatusLabel({ status: 'published', published_at: '2026-11-02T17:00:00Z' }, now),
    ).toBe('Scheduled');
    expect(
      newsStatusLabel({ status: 'published', published_at: '2026-10-01T00:00:00Z' }, now),
    ).toBe('Published');
  });

  it('says a story the coalition moderated is hidden by the coalition, whatever its status', () => {
    expect(MODERATED_STATUS).toBe('Hidden by the coalition');
    for (const status of ['published', 'hidden', 'draft']) {
      expect(
        newsStatusLabel({ status, published_at: '2026-10-01T00:00:00Z', moderated: true }, now),
      ).toBe(MODERATED_STATUS);
    }
    expect(
      newsStatusLabel(
        { status: 'hidden', published_at: '2026-10-01T00:00:00Z', moderated: false },
        now,
      ),
    ).toBe('Hidden');
    expect(newsStatusLabel({ status: 'published', published_at: null, moderated: null }, now)).toBe(
      'Published',
    );
  });
});

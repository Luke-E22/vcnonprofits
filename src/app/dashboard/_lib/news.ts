// Pure helpers for the News tab (SPEC 5.11, 9): the quota line, the excerpt preview, the schedule
// time in the county's time zone and the status words on the list. Safe in client components.

import { SITE_TIME_ZONE } from '@/lib/data/format';
import { excerptFromMarkdown } from '@/lib/news/excerpt';

import type { PublishChoice } from './schemas';

// ---------------------------------------------------------------------------
// Quota
// ---------------------------------------------------------------------------

export interface QuotaStatus {
  /** The line above the compose form. */
  line: string;
  /** True when the compose button is disabled. */
  reached: boolean;
  /** The SPEC 5.11 message shown beside the disabled button, or null while posting is open. */
  blockedMessage: string | null;
}

export const POSTING_PAUSED_MESSAGE =
  'Posting is paused because your membership is not in good standing. See the Membership tab.';

/** The trigger's refusal when the count could not be read first. */
export const QUOTA_USED_MESSAGE = 'You have used your posts for this year. Upgrade to post more.';

export const EMPTY_EXCERPT_MESSAGE =
  'Start the story with a paragraph of text. The excerpt on the News feed comes from it.';

/** The SPEC 5.11 message, word for word. */
export function quotaReachedMessage(limit: number): string {
  return `You have used your ${limit} posts for this year. Upgrade to post more.`;
}

/**
 * posts_per_year against news_quota_used. A null limit is unlimited (founding partners). A null
 * count means it could not be read: posting stays open and the database trigger still enforces
 * the quota.
 */
export function quotaStatus(used: number | null, limit: number | null): QuotaStatus {
  if (limit === null) {
    return { line: 'Unlimited posts', reached: false, blockedMessage: null };
  }
  const plural = limit === 1 ? 'post' : 'posts';
  if (used === null) {
    return {
      line: `${limit} ${plural} a year. We could not read how many you have used.`,
      reached: false,
      blockedMessage: null,
    };
  }
  if (used >= limit) {
    return {
      line: `${limit} of ${limit} ${plural} used this membership year.`,
      reached: true,
      blockedMessage: quotaReachedMessage(limit),
    };
  }
  const left = limit - used;
  return {
    line: `${used} of ${limit} ${plural} used this membership year. ${left} left.`,
    reached: false,
    blockedMessage: null,
  };
}

// ---------------------------------------------------------------------------
// Excerpt preview
// ---------------------------------------------------------------------------

export const EXCERPT_PREVIEW_LABEL = 'Excerpt, taken from your first paragraph';
export const EXCERPT_PREVIEW_EMPTY =
  'Your excerpt appears here once the story has a first paragraph.';

/** The excerpt the story will carry: the first paragraph, plain text, 240 characters at most. */
export function excerptPreview(body: string): string {
  return excerptFromMarkdown(body ?? '');
}

// ---------------------------------------------------------------------------
// Schedule time
// ---------------------------------------------------------------------------

const DATETIME_LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

/** Milliseconds the zone is ahead of UTC at an instant (negative in California). */
function zoneOffsetMs(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((entry) => entry.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
    part('second'),
  );
  return asUtc - (instant - (instant % 1000));
}

/**
 * A datetime-local value ("2026-11-02T09:00") read as a wall-clock time in the county, as the
 * instant it names. Null for anything malformed or for a time that does not exist.
 */
export function zonedDateTimeToUtc(local: string, timeZone: string = SITE_TIME_ZONE): Date | null {
  const match = DATETIME_LOCAL.exec(local.trim());
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map((n) => Number(n ?? 0));
  if (hour > 23 || minute > 59 || second > 59) return null;
  const wall = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(wall);
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  // Guess with the offset at the wall time, then correct with the offset at the guess, which
  // settles the two days a year the clocks change.
  const guess = wall - zoneOffsetMs(wall, timeZone);
  return new Date(wall - zoneOffsetMs(guess, timeZone));
}

/** An instant as a datetime-local value in the county, for the input's min attribute. */
export function toDateTimeLocal(instant: Date, timeZone: string = SITE_TIME_ZONE): string {
  const shifted = new Date(instant.getTime() + zoneOffsetMs(instant.getTime(), timeZone));
  return shifted.toISOString().slice(0, 16);
}

export const SCHEDULE_REQUIRED_ERROR = 'Choose a date and time to publish.';
export const SCHEDULE_PAST_ERROR = 'Choose a time in the future, or publish now.';
export const SCHEDULE_TOO_FAR_ERROR = 'Schedule the story within the next year.';
const SCHEDULE_MAX_MS = 366 * 24 * 60 * 60 * 1000;

export type PublishPlan =
  | { ok: true; status: 'published' | 'draft'; publishedAt: Date | null }
  | { ok: false; field: 'schedule_at'; message: string };

/** The status and published_at a new story gets from the "When" choice. */
export function resolvePublishTime(
  when: PublishChoice,
  scheduleAt: string | null,
  now: Date,
): PublishPlan {
  if (when === 'draft') return { ok: true, status: 'draft', publishedAt: null };
  if (when === 'now') return { ok: true, status: 'published', publishedAt: now };
  if (!scheduleAt) return { ok: false, field: 'schedule_at', message: SCHEDULE_REQUIRED_ERROR };
  const at = zonedDateTimeToUtc(scheduleAt);
  if (!at) return { ok: false, field: 'schedule_at', message: SCHEDULE_REQUIRED_ERROR };
  if (at.getTime() <= now.getTime()) {
    return { ok: false, field: 'schedule_at', message: SCHEDULE_PAST_ERROR };
  }
  if (at.getTime() - now.getTime() > SCHEDULE_MAX_MS) {
    return { ok: false, field: 'schedule_at', message: SCHEDULE_TOO_FAR_ERROR };
  }
  return { ok: true, status: 'published', publishedAt: at };
}

// ---------------------------------------------------------------------------
// The list of stories
// ---------------------------------------------------------------------------

export const MODERATED_STATUS = 'Hidden by the coalition';

export type NewsListStatus =
  'Draft' | 'Hidden' | typeof MODERATED_STATUS | 'Scheduled' | 'Published';

/**
 * The status word for a story on the dashboard list. A story an admin moderated is hidden by the
 * coalition whatever its status says, and it is the one state a member cannot change.
 */
export function newsStatusLabel(
  item: { status: string; published_at: string | null; moderated?: boolean | null },
  now: Date,
): NewsListStatus {
  if (item.moderated === true) return MODERATED_STATUS;
  if (item.status === 'draft') return 'Draft';
  if (item.status === 'hidden') return 'Hidden';
  const at = item.published_at ? Date.parse(item.published_at) : Number.NaN;
  if (Number.isFinite(at) && at > now.getTime()) return 'Scheduled';
  return 'Published';
}

/** "Oct 24, 2026, 9:00 AM" in the county, for scheduled stories and the RSS tab. */
export function formatDateTimeCard(input: string | Date | null | undefined): string {
  if (!input) return '';
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: SITE_TIME_ZONE,
  }).format(date);
}

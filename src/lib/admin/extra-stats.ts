// The extra Stats an admin publishes for About's Sector numbers (SPEC 5.8, 5.12): the form rules,
// the changes to the list and the version a row action carries. Pure, and light enough for the
// client form to import its limits from.

import { z } from 'zod';

import type { ExtraStat } from '@/lib/data/types';

/** About shows the home page numbers and then at most this many extra ones. */
export const MAX_EXTRA_STATS = 8;

/** The longest label, number and source the form accepts, in characters. */
export const EXTRA_STAT_LIMITS = { label: 60, value: 24, source: 160 } as const;

/** The earliest year a source may name. The latest is the current year plus one. */
export const FIRST_SOURCE_YEAR = 1990;

/** U+2014, built from its code point so this file never carries the character itself. */
const EM_DASH = String.fromCharCode(0x2014);

export const EM_DASH_MESSAGE = 'Use a comma, a period or a colon instead of an em dash.';
export const EXTRA_STATS_FULL_MESSAGE = `About shows at most ${MAX_EXTRA_STATS} extra numbers. Remove one before you add another.`;
export const EXTRA_STAT_NOT_FOUND =
  'That number is no longer on the list. Reload the page to see the current list.';
export const EXTRA_STATS_CHANGED =
  'The numbers changed after this page loaded, so nothing was saved. Reload the page and try again.';
export const LABEL_TAKEN_MESSAGE = 'Another number already uses this label. Give each one its own.';
export const LABEL_RESERVED_MESSAGE =
  'A home page number already uses this label, and About shows both. Give this one its own.';

/** The latest year a source may name: next year, for a figure dated ahead, such as a fiscal year. */
export function lastSourceYear(now: Date = new Date()): number {
  return now.getUTCFullYear() + 1;
}

/** Every four digit run in the source that is not part of a longer number. */
export function sourceYears(source: string): number[] {
  return Array.from(source.matchAll(/(?<!\d)\d{4}(?!\d)/g), (match) => Number(match[0]));
}

/** Whether the source names a year from FIRST_SOURCE_YEAR to lastYear. */
export function namesSourceYear(source: string, lastYear: number): boolean {
  return sourceYears(source).some((year) => year >= FIRST_SOURCE_YEAR && year <= lastYear);
}

/** A label compared with another: case, spacing at the ends and runs of spaces do not count. */
export function labelKey(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

function textField(limit: number, empty: string, tooLong: string) {
  return z
    .string()
    .trim()
    .min(1, empty)
    .max(limit, tooLong)
    .refine((text) => !text.includes(EM_DASH), EM_DASH_MESSAGE);
}

export interface ExtraStatSchemaOptions {
  /** Today, for the latest year a source may name. */
  now?: Date;
  /** The labels of the other numbers on the list. A label may be used once. */
  otherLabels?: readonly string[];
  /**
   * Labels the list may never use: the home page numbers, which About shows first and keys by
   * label as it does the extra ones (HOME_STAT_LABELS in src/components/home/stats.ts).
   */
  reservedLabels?: readonly string[];
}

const L = EXTRA_STAT_LIMITS;

/**
 * One number as the admin types it. All three fields are required and trimmed, so the Stat on
 * About never gets an empty source (CLAUDE.md: a Stat without a source does not ship), and the
 * source must name the year of the data (BRAND.md: every number names its source and date).
 */
export function extraStatSchema({
  now = new Date(),
  otherLabels = [],
  reservedLabels = [],
}: ExtraStatSchemaOptions = {}) {
  const lastYear = lastSourceYear(now);
  const taken = new Set(otherLabels.map(labelKey));
  const reserved = new Set(reservedLabels.map(labelKey));
  return z.object({
    label: textField(L.label, 'Enter a label.', `Keep the label to ${L.label} characters or fewer.`)
      .refine((label) => !reserved.has(labelKey(label)), LABEL_RESERVED_MESSAGE)
      .refine((label) => !taken.has(labelKey(label)), LABEL_TAKEN_MESSAGE),
    value: textField(
      L.value,
      'Enter the number as it should read.',
      `Keep the number to ${L.value} characters or fewer.`,
    ),
    source: textField(
      L.source,
      'Enter the source. A number without a source does not ship.',
      `Keep the source to ${L.source} characters or fewer.`,
    ).refine(
      (source) => namesSourceYear(source, lastYear),
      `Name the date of the data: the source needs a year from ${FIRST_SOURCE_YEAR} to ${lastYear}.`,
    ),
  });
}

/** Parse the label, number and source of the form. */
export function parseExtraStat(
  input: { label: string; value: string; source: string },
  options: ExtraStatSchemaOptions = {},
) {
  return extraStatSchema(options).safeParse(input);
}

/** How many numbers the list may hold after an add. */
export const extraStatCountSchema = z.number().int().max(MAX_EXTRA_STATS, EXTRA_STATS_FULL_MESSAGE);

/**
 * Which number a row action is for: its place on the list and the version of the list the page
 * showed. The action refuses when the stored list no longer has that version, so an index can
 * never point at a different number than the one on screen.
 */
export const extraStatTargetSchema = z.object({
  index: z
    .string()
    .regex(/^\d{1,3}$/, EXTRA_STAT_NOT_FOUND)
    .transform(Number),
  version: z.string().regex(/^[0-9a-f]{8}$/, EXTRA_STATS_CHANGED),
});

export const extraStatMoveSchema = extraStatTargetSchema.extend({
  direction: z.enum(['up', 'down'], 'Choose to move the number up or down.'),
});

export type ExtraStatDirection = z.infer<typeof extraStatMoveSchema>['direction'];

/**
 * A short fingerprint of the list (32 bit FNV-1a over its JSON), sent with every row action and
 * compared with the stored list before anything is written. Not a security measure: the admin
 * check comes first. It only keeps two open pages from editing by stale positions.
 */
export function extraStatsVersion(list: readonly ExtraStat[]): string {
  const text = JSON.stringify(list.map((stat) => [stat.label, stat.value, stat.source]));
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export type ExtraStatChange = { ok: true; next: ExtraStat[] } | { ok: false; message: string };

function inRange(list: readonly ExtraStat[], index: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < list.length;
}

/** The list with the number at index swapped with its neighbor; refused at either end. */
export function extraStatsMoved(
  list: readonly ExtraStat[],
  index: number,
  direction: ExtraStatDirection,
): ExtraStatChange {
  if (!inRange(list, index)) return { ok: false, message: EXTRA_STAT_NOT_FOUND };
  const to = direction === 'up' ? index - 1 : index + 1;
  if (to < 0) return { ok: false, message: 'That number is already first.' };
  if (to >= list.length) return { ok: false, message: 'That number is already last.' };
  const next = [...list];
  [next[index], next[to]] = [next[to], next[index]];
  return { ok: true, next };
}

/** The list without the number at index. */
export function extraStatsWithout(list: readonly ExtraStat[], index: number): ExtraStatChange {
  if (!inRange(list, index)) return { ok: false, message: EXTRA_STAT_NOT_FOUND };
  return { ok: true, next: list.filter((_, at) => at !== index) };
}

/** The list with the number at index replaced, in the same place. */
export function extraStatsReplaced(
  list: readonly ExtraStat[],
  index: number,
  stat: ExtraStat,
): ExtraStatChange {
  if (!inRange(list, index)) return { ok: false, message: EXTRA_STAT_NOT_FOUND };
  return { ok: true, next: list.map((current, at) => (at === index ? stat : current)) };
}

// The Donor Match tunables in the settings table (SPEC 4, 6.6, 8.1): validation for the admin form
// and the conversion from settings rows to the MatchSettings src/lib/match scores with. Pure.

import { z } from 'zod';

import { DEFAULT_MATCH_SETTINGS, type MatchSettings } from '@/lib/match/types';

export const MATCH_SETTING_KEYS = {
  results_count: 'match.results_count',
  featured_max_slots: 'match.featured_max_slots',
  featured_min_score: 'match.featured_min_score',
  city_penalty: 'match.city_penalty',
} as const satisfies Record<keyof MatchSettings, string>;

export const FEATURED_CAP_KEY = 'featured.cap_per_cause';

export const ADMIN_SETTING_KEYS = [...Object.values(MATCH_SETTING_KEYS), FEATURED_CAP_KEY];

/** The ranges the form accepts. They keep results non-empty and Featured below the organic floor. */
export const SETTING_RANGES = {
  results_count: { min: 1, max: 10 },
  featured_max_slots: { min: 0, max: 9 },
  featured_min_score: { min: 0, max: 1 },
  city_penalty: { min: 0.1, max: 1 },
  cap_per_cause: { min: 1, max: 100 },
} as const;

export interface AdminSettingsValues extends MatchSettings {
  /** null means no cap (SPEC 8.1, [CONFIRM] SPEC 14 item 2). */
  cap_per_cause: number | null;
}

function numberField(label: string, min: number, max: number, integer: boolean) {
  return z
    .string()
    .trim()
    .min(1, `Enter ${label}.`)
    .transform((value, context) => {
      const parsed = Number(value);
      if (!Number.isFinite(parsed)) {
        context.addIssue({ code: 'custom', message: `${capitalize(label)} must be a number.` });
        return z.NEVER;
      }
      if (integer && !Number.isInteger(parsed)) {
        context.addIssue({
          code: 'custom',
          message: `${capitalize(label)} must be a whole number.`,
        });
        return z.NEVER;
      }
      if (parsed < min || parsed > max) {
        context.addIssue({
          code: 'custom',
          message: `${capitalize(label)} must be from ${min} to ${max}.`,
        });
        return z.NEVER;
      }
      return parsed;
    });
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const R = SETTING_RANGES;

/** The admin form. featured_max_slots must leave one organic slot (SPEC 6.6 step 5). */
export const settingsFormSchema = z
  .object({
    results_count: numberField('the results count', R.results_count.min, R.results_count.max, true),
    featured_max_slots: numberField(
      'the Featured slots',
      R.featured_max_slots.min,
      R.featured_max_slots.max,
      true,
    ),
    featured_min_score: numberField(
      'the Featured minimum score',
      R.featured_min_score.min,
      R.featured_min_score.max,
      false,
    ),
    city_penalty: numberField('the city penalty', R.city_penalty.min, R.city_penalty.max, false),
    cap_per_cause: z
      .string()
      .trim()
      .transform((value, context) => {
        if (value === '') return null;
        const parsed = Number(value);
        const { min, max } = R.cap_per_cause;
        if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
          context.addIssue({
            code: 'custom',
            message: `The cap must be a whole number from ${min} to ${max}, or empty for no cap.`,
          });
          return z.NEVER;
        }
        return parsed;
      }),
  })
  .superRefine((values, context) => {
    if (values.featured_max_slots >= values.results_count) {
      context.addIssue({
        code: 'custom',
        path: ['featured_max_slots'],
        message:
          'Leave at least one organic result: Featured slots must be fewer than the results count.',
      });
    }
  });

/** Parse the form fields. */
export function parseSettingsForm(input: Record<string, string>) {
  return settingsFormSchema.safeParse(input);
}

export interface SettingsWrites {
  /** Rows to upsert by key, keyed as SPEC 4 names them. */
  upsert: Array<{ key: string; value: number }>;
  /** Keys to delete. */
  remove: string[];
}

/**
 * The settings writes for the form values. settings.value is jsonb not null, and PostgREST turns
 * a JSON null in a request body into SQL NULL, so `no cap` cannot be written as a null value.
 * It is written by removing the featured.cap_per_cause row instead: every reader (the join page,
 * the dashboard, the Stripe checkout and this form) already reads a missing cap as no cap.
 */
export function settingsWrites(values: AdminSettingsValues): SettingsWrites {
  const upsert = [
    { key: MATCH_SETTING_KEYS.results_count, value: values.results_count },
    { key: MATCH_SETTING_KEYS.featured_max_slots, value: values.featured_max_slots },
    { key: MATCH_SETTING_KEYS.featured_min_score, value: values.featured_min_score },
    { key: MATCH_SETTING_KEYS.city_penalty, value: values.city_penalty },
  ];
  if (values.cap_per_cause === null) return { upsert, remove: [FEATURED_CAP_KEY] };
  return {
    upsert: [...upsert, { key: FEATURED_CAP_KEY, value: values.cap_per_cause }],
    remove: [],
  };
}

function numeric(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

/**
 * The stored settings as form values. A missing or malformed match.* row falls back to the SPEC 4
 * default so scoring always has a value; the cap stays null unless a number is stored.
 */
export function settingsFromRows(
  rows: ReadonlyArray<{ key: string; value: unknown }>,
): AdminSettingsValues {
  const byKey = new Map(rows.map((row) => [row.key, row.value]));
  const read = (field: keyof MatchSettings): number =>
    numeric(byKey.get(MATCH_SETTING_KEYS[field])) ?? DEFAULT_MATCH_SETTINGS[field];
  const cap = numeric(byKey.get(FEATURED_CAP_KEY));
  return {
    results_count: read('results_count'),
    featured_max_slots: read('featured_max_slots'),
    featured_min_score: read('featured_min_score'),
    city_penalty: read('city_penalty'),
    cap_per_cause: cap,
  };
}

/** The MatchSettings src/lib/match reads, from the admin values. */
export function toMatchSettings(values: AdminSettingsValues): MatchSettings {
  return {
    results_count: values.results_count,
    featured_max_slots: values.featured_max_slots,
    featured_min_score: values.featured_min_score,
    city_penalty: values.city_penalty,
  };
}

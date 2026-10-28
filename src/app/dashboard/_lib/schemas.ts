// The zod schemas behind every dashboard form, and the parsers that read a FormData into them.
// Pure: the profile form also runs the logo check in the browser before it uploads.
//
// The schemas validate shape only. Which organization a write touches never comes from a form:
// every action re-reads the member's org_id from their profile (src/app/dashboard/_lib/member.ts).

import { z } from 'zod';

import { CAUSE_AREAS, NEWS_CATEGORIES, type CauseKey } from '@/data/cause-areas';
import { CITY_OPTIONS } from '@/data/cities';

import { EDITABLE_VECTOR_KEYS, type EditableVectorKey } from './vector-keys';

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

export const URL_ERROR = 'Enter a web address that starts with https:// or http://.';
export const URL_MAX_LENGTH = 2048;

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * A typed web address, trimmed, with https:// added when no scheme was typed at all, so
 * "example.org" saves as "https://example.org". Blank comes back null. Other schemes, such as
 * javascript: or mailto:, are kept as typed so isHttpUrl can refuse them.
 */
export function normalizeWebAddress(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  if (SCHEME.test(trimmed) && !/^[^/]*\.[^/]*:\d/.test(trimmed)) return trimmed;
  return `https://${trimmed.replace(/^\/+/, '')}`;
}

/** True for an absolute http or https address with a dotted host name. */
export function isHttpUrl(value: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  return parsed.hostname.includes('.') && !parsed.hostname.startsWith('.');
}

function blankToNull(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return value;
  const trimmed = value.replace(/\r\n?/g, '\n').trim();
  return trimmed === '' ? null : trimmed;
}

const webUrl = z
  .string()
  .max(URL_MAX_LENGTH, { error: 'Keep the address under 2,048 characters.' })
  .refine(isHttpUrl, { error: URL_ERROR });

/** An optional web address: blank is null, anything else must be http or https. */
export const optionalWebUrlSchema = z.preprocess(
  (value) => (typeof value === 'string' ? normalizeWebAddress(value) : (value ?? null)),
  webUrl.nullable(),
);

function optionalText(max: number, noun: string) {
  return z.preprocess(
    blankToNull,
    z
      .string()
      .max(max, { error: `Keep the ${noun} under ${max.toLocaleString('en-US')} characters.` })
      .nullable(),
  );
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const recordId = (noun: string) =>
  z.string({ error: `That ${noun} could not be found.` }).regex(UUID_PATTERN, {
    error: `That ${noun} could not be found.`,
  });

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------

export const MISSION_MAX = 500;
export const DESCRIPTION_MAX = 10_000;
export const PHONE_MAX = 40;
export const MAX_CAUSE_AREAS = 5;

export const PHONE_ERROR = 'Enter a phone number, such as 805-555-0100.';
export const CAUSE_LIMIT_ERROR = 'Choose up to five cause areas.';
export const SLIDER_ERROR = 'Choose a value from 0 to 100.';

const PHONE_PATTERN = /^[0-9+().\-\s]+(?:\s*(?:x|ext\.?)\s*\d{1,6})?$/i;

/** A phone number: digits with the usual separators, an optional extension, seven digits or more. */
export function isPhoneNumber(value: string): boolean {
  if (!PHONE_PATTERN.test(value)) return false;
  const digits = value.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 20;
}

const CAUSE_KEY_LIST = CAUSE_AREAS.map((cause) => cause.key) as [CauseKey, ...CauseKey[]];

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

/** One "What you do" slider: a whole number from 0 to 100. A missing value is an error, not 0. */
export const sliderValueSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() !== '' ? Number(value) : undefined),
  z
    .number({ error: SLIDER_ERROR })
    .int({ error: SLIDER_ERROR })
    .min(0, { error: SLIDER_ERROR })
    .max(100, { error: SLIDER_ERROR }),
);

export const matchVectorSlidersSchema = z.object(
  Object.fromEntries(EDITABLE_VECTOR_KEYS.map((key) => [key, sliderValueSchema])) as Record<
    EditableVectorKey,
    typeof sliderValueSchema
  >,
);

export type MatchVectorSliders = Record<EditableVectorKey, number>;

export const profileSchema = z.object({
  mission: optionalText(MISSION_MAX, 'mission'),
  description: optionalText(DESCRIPTION_MAX, 'description'),
  website: optionalWebUrlSchema,
  phone: z.preprocess(
    blankToNull,
    z
      .string()
      .max(PHONE_MAX, { error: PHONE_ERROR })
      .refine(isPhoneNumber, { error: PHONE_ERROR })
      .nullable(),
  ),
  donate_url: optionalWebUrlSchema,
  cause_areas: z
    .array(z.enum(CAUSE_KEY_LIST, { error: 'Choose cause areas from the list.' }))
    .transform(unique)
    .refine((causes) => causes.length <= MAX_CAUSE_AREAS, { error: CAUSE_LIMIT_ERROR }),
  cities_served: z
    .array(z.enum(CITY_OPTIONS, { error: 'Choose cities from the list.' }))
    .transform(unique),
  countywide: z.boolean(),
  vector: matchVectorSlidersSchema,
});

export type ProfileInput = z.infer<typeof profileSchema>;

/** The name of each slider input in the profile form. */
export function sliderFieldName(key: EditableVectorKey): string {
  return `vector.${key}`;
}

/** The profile form's FormData in the shape profileSchema reads. */
export function profileFormInput(formData: FormData): Record<string, unknown> {
  const text = (name: string) => {
    const value = formData.get(name);
    return typeof value === 'string' ? value : null;
  };
  const list = (name: string) =>
    formData.getAll(name).filter((value): value is string => typeof value === 'string');
  return {
    mission: text('mission'),
    description: text('description'),
    website: text('website'),
    phone: text('phone'),
    donate_url: text('donate_url'),
    cause_areas: list('cause_areas'),
    cities_served: list('cities_served'),
    countywide: formData.get('countywide') === 'on',
    vector: Object.fromEntries(
      EDITABLE_VECTOR_KEYS.map((key) => [key, text(sliderFieldName(key))]),
    ),
  };
}

// ---------------------------------------------------------------------------
// Logo
// ---------------------------------------------------------------------------

/** The public Storage bucket for member logos. */
export const LOGOS_BUCKET = 'logos';

export const LOGO_MAX_BYTES = 2 * 1024 * 1024;

/**
 * The image types the public logos bucket accepts (supabase/migrations/..._storage.sql). SVG is
 * refused there because a public SVG can carry script, so it is refused here first.
 */
export const LOGO_EXTENSIONS = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
} as const;
export type LogoExtension = (typeof LOGO_EXTENSIONS)[keyof typeof LOGO_EXTENSIONS];
export const LOGO_ACCEPT = Object.keys(LOGO_EXTENSIONS).join(',');

export const LOGO_TYPE_ERROR = 'Choose a PNG, JPEG or WebP image.';
export const LOGO_SVG_ERROR = 'SVG logos are not accepted. Save your logo as a PNG, JPEG or WebP.';
export const LOGO_SIZE_ERROR = 'Choose an image of 2 MB or less.';

export type LogoCheck = { ok: true; extension: LogoExtension } | { ok: false; message: string };

/** Whether a chosen file can be uploaded as the logo, and the extension it is stored under. */
export function checkLogoFile(file: { type: string; size: number; name?: string }): LogoCheck {
  const type = file.type.toLowerCase();
  const extension = LOGO_EXTENSIONS[type as keyof typeof LOGO_EXTENSIONS];
  if (!extension) {
    const svg = type === 'image/svg+xml' || /\.svgz?$/i.test(file.name ?? '');
    return { ok: false, message: svg ? LOGO_SVG_ERROR : LOGO_TYPE_ERROR };
  }
  if (file.size <= 0) return { ok: false, message: LOGO_TYPE_ERROR };
  if (file.size > LOGO_MAX_BYTES) return { ok: false, message: LOGO_SIZE_ERROR };
  return { ok: true, extension };
}

/** logos/<org id>/logo.<ext>: the one path a member's logo is stored under. */
export function logoPathFor(orgId: string, extension: LogoExtension): string {
  return `${orgId}/logo.${extension}`;
}

/** True only for this organization's own logo path, so a form cannot point logo_path elsewhere. */
export function isLogoPathFor(orgId: string, path: string): boolean {
  return Object.values(LOGO_EXTENSIONS).some((extension) => path === logoPathFor(orgId, extension));
}

// ---------------------------------------------------------------------------
// News
// ---------------------------------------------------------------------------

/** Members post under a cause area; Coalition is the coalition's own category. */
export const MEMBER_NEWS_CATEGORIES = NEWS_CATEGORIES.filter(
  (category) => category !== 'Coalition',
) as [string, ...string[]];

export const HEADLINE_MAX = 160;
export const BODY_MAX = 20_000;

export const PUBLISH_CHOICES = ['now', 'schedule', 'draft'] as const;
export type PublishChoice = (typeof PUBLISH_CHOICES)[number];

export const newsComposeSchema = z.object({
  headline: z
    .string({ error: 'Write a headline.' })
    .trim()
    .min(1, { error: 'Write a headline.' })
    .max(HEADLINE_MAX, { error: `Keep the headline under ${HEADLINE_MAX} characters.` }),
  body: z
    .string({ error: 'Write the story.' })
    .transform((value) => value.replace(/\r\n?/g, '\n').trim())
    .pipe(
      z
        .string()
        .min(1, { error: 'Write the story.' })
        .max(BODY_MAX, {
          error: `Keep the story under ${BODY_MAX.toLocaleString('en-US')} characters.`,
        }),
    ),
  category: z.enum(MEMBER_NEWS_CATEGORIES, { error: 'Choose a category.' }),
  when: z.enum(PUBLISH_CHOICES, { error: 'Choose when to publish.' }),
  schedule_at: z.preprocess(blankToNull, z.string().nullable()),
});

export type NewsComposeInput = z.infer<typeof newsComposeSchema>;

export function newsComposeFormInput(formData: FormData): Record<string, unknown> {
  return {
    headline: formData.get('headline'),
    body: formData.get('body'),
    category: formData.get('category'),
    when: formData.get('when'),
    schedule_at: formData.get('schedule_at'),
  };
}

export const NEWS_STATUS_ERROR = 'A story can only be hidden or unhidden here.';

/**
 * Hide (hidden) or unhide (published) one of your own stories. An admin moderates a story with
 * news_items.moderated instead, which a member can never change, so an unhide here never undoes
 * moderation (SPEC 9, supabase/migrations/20261028000100_integration.sql).
 */
export const newsStatusSchema = z.object({
  id: recordId('story'),
  status: z.enum(['hidden', 'published'], { error: NEWS_STATUS_ERROR }),
});

export const newsItemIdSchema = z.object({ id: recordId('story') });

// ---------------------------------------------------------------------------
// RSS
// ---------------------------------------------------------------------------

export const FEED_URL_ERROR = 'Enter the full address of your feed, starting with https://.';

export const feedUrlSchema = z.object({
  url: z.preprocess(
    (value) => (typeof value === 'string' ? normalizeWebAddress(value) : null),
    z
      .string({ error: FEED_URL_ERROR })
      .max(URL_MAX_LENGTH, { error: 'Keep the address under 2,048 characters.' })
      .refine(isHttpUrl, { error: FEED_URL_ERROR }),
  ),
});

// ---------------------------------------------------------------------------
// Membership
// ---------------------------------------------------------------------------

export const FEATURED_CONFIRM_LABEL = 'Charge my saved card now, prorated to my renewal date';
export const FEATURED_CONFIRM_ERROR = 'Check the box to confirm the charge.';

export const featuredConfirmSchema = z.object({
  confirm: z.literal('on', { error: FEATURED_CONFIRM_ERROR }),
});

export const EMAIL_ERROR = 'Enter an email address, such as you@example.org.';

export const waitlistSchema = z.object({
  email: z.preprocess(
    (value) => (typeof value === 'string' ? value.trim() : value),
    z.email({ error: EMAIL_ERROR }).max(254, { error: EMAIL_ERROR }),
  ),
});

// ---------------------------------------------------------------------------
// Policy Agenda
// ---------------------------------------------------------------------------

export const signOnSchema = z.object({ position_id: recordId('position') });

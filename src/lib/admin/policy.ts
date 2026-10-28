// Policy Agenda positions in the admin (SPEC 5.9, 5.12): the form schema and the publish guard.
// A position the public can read (published or adopted) must have all three sections written and
// none of them may still carry a "[PLACEHOLDER" or "[CONFIRM" marker, so a draft's marked gaps can
// never reach a council member. Pure: no database, no Next.js.

import { z } from 'zod';

import { POLICY_STATUSES, type PolicyStatus } from '@/lib/supabase/types';

/** The three fixed sections, in the order the position page shows them. */
export const POLICY_SECTIONS = [
  { field: 'position_md', label: 'Position' },
  { field: 'evidence_md', label: 'Evidence' },
  { field: 'ask_md', label: 'The ask' },
] as const;

export type PolicySectionField = (typeof POLICY_SECTIONS)[number]['field'];

/** The markers a draft uses for text Luke has not supplied yet. Matched without regard to case. */
export const PLACEHOLDER_MARKERS = ['[PLACEHOLDER', '[CONFIRM'] as const;

/** The statuses the public can read (policy_positions_public_select). */
export const PUBLIC_POLICY_STATUSES: readonly PolicyStatus[] = ['published', 'adopted'];

export function isPublicPolicyStatus(status: string): boolean {
  return (PUBLIC_POLICY_STATUSES as readonly string[]).includes(status);
}

export type PolicySections = Partial<Record<PolicySectionField, string | null>>;

export interface PublishBlocker {
  field: PolicySectionField;
  label: string;
  /** The marker found, or null when the section is empty. */
  marker: string | null;
  message: string;
}

/** The first marker a section contains, or null. */
export function placeholderMarkerIn(text: string | null | undefined): string | null {
  const upper = (text ?? '').toUpperCase();
  return PLACEHOLDER_MARKERS.find((marker) => upper.includes(marker)) ?? null;
}

/** Every reason the position cannot be shown to the public, section by section. */
export function publishBlockers(position: PolicySections): PublishBlocker[] {
  const blockers: PublishBlocker[] = [];
  for (const section of POLICY_SECTIONS) {
    const text = (position[section.field] ?? '').trim();
    if (!text) {
      blockers.push({
        field: section.field,
        label: section.label,
        marker: null,
        message: `${section.label} is empty.`,
      });
      continue;
    }
    const marker = placeholderMarkerIn(text);
    if (marker) {
      blockers.push({
        field: section.field,
        label: section.label,
        marker,
        message: `${section.label} still contains ${marker}. Replace it before publishing.`,
      });
    }
  }
  return blockers;
}

/** One sentence naming every blocked section, or null when the position may be published. */
export function publishRefusal(position: PolicySections): string | null {
  const blockers = publishBlockers(position);
  if (blockers.length === 0) return null;
  return blockers.map((blocker) => blocker.message).join(' ');
}

/**
 * Why a position may not be deleted, or null when it may. The public can read a published or
 * adopted one, and sign_ons rows would go with a signed one.
 */
export function deleteRefusal(status: string, signOnCount: number): string | null {
  if (isPublicPolicyStatus(status)) {
    return 'The public can read this position. Set its status to archived first.';
  }
  if (signOnCount > 0) {
    const who = signOnCount === 1 ? '1 organization' : `${signOnCount} organizations`;
    return `${who} signed it. Keep it archived so the record of who signed stays.`;
  }
  return null;
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function isRealDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be ${max} characters or fewer.`)
    .transform((value) => (value.length > 0 ? value : null));

/** The create and edit form. Empty optional fields become null. */
export const policyFormSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(1, 'Enter a slug.')
    .max(120, 'Keep the slug to 120 characters or fewer.')
    .regex(SLUG, 'Use lower-case letters, numbers and single hyphens, such as fund-the-work.'),
  title: z
    .string()
    .trim()
    .min(1, 'Enter a title.')
    .max(200, 'Keep the title to 200 characters or fewer.'),
  summary: optionalText(500, 'The summary'),
  position_md: optionalText(20000, 'Position'),
  evidence_md: optionalText(20000, 'Evidence'),
  ask_md: optionalText(20000, 'The ask'),
  deadline: z
    .string()
    .trim()
    .refine((value) => value === '' || isRealDate(value), 'Enter the deadline as a date.')
    .transform((value) => (value === '' ? null : value)),
  status: z.enum(POLICY_STATUSES, { message: 'Choose a status.' }),
});

export type PolicyFormValues = z.output<typeof policyFormSchema>;

export const POLICY_STATUS_LABELS: Record<PolicyStatus, string> = {
  draft: 'Draft',
  published: 'Published',
  adopted: 'Adopted',
  archived: 'Archived',
};

// Small pure helpers for Policy Agenda pages (SPEC 5.8, 5.9). Safe in client and server code.

import { formatCount, formatDateCard } from '@/lib/data/format';

/**
 * The marker supabase/seed.sql puts in front of every evidence paragraph Luke has not written
 * yet (SPEC 5.9, 14 item 6). A published position never contains it; if one ever does, the page
 * marks it instead of showing it as finished text.
 */
export const PLACEHOLDER_MARKER = '[PLACEHOLDER';

/** The inline marker for a fact Luke still has to confirm, such as "[CONFIRM service lines]". */
export const CONFIRM_MARKER = '[CONFIRM';

export function hasPlaceholder(text: string | null | undefined): boolean {
  return Boolean(text && text.includes(PLACEHOLDER_MARKER));
}

export function hasConfirmMarker(text: string | null | undefined): boolean {
  return Boolean(text && text.includes(CONFIRM_MARKER));
}

/** "Signed by 2 organizations", "Signed by 1 organization", or the line for none yet. */
export function signOnLine(count: number): string {
  if (count <= 0) return 'No organization has signed yet.';
  if (count === 1) return 'Signed by 1 organization';
  return `Signed by ${formatCount(count)} organizations`;
}

/**
 * Why the list of signed organizations is shorter than the count, or null when it is not. The
 * data layer counts every sign-on but names only organizations whose profile is public: one the
 * IRS refresh or an admin hid is counted, left off the list and never linked to.
 */
export function unlistedSignOnLine(count: number, listed: number): string | null {
  const unlisted = count - listed;
  if (unlisted <= 0) return null;
  if (unlisted === 1) {
    return '1 signing organization is not listed because its profile is not public.';
  }
  return `${formatCount(unlisted)} signing organizations are not listed because their profiles are not public.`;
}

/** "Deadline Oct 24, 2026" for the gold Tag, or null when the position has no deadline. */
export function deadlineLabel(deadline: string | null | undefined): string | null {
  const date = formatDateCard(deadline);
  return date ? `Deadline ${date}` : null;
}

/** The position page for a slug. */
export function positionHref(slug: string): string {
  return `/about/policy/${slug}`;
}

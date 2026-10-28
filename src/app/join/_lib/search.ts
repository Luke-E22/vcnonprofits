// Limits for GET /join/search, the organization lookup behind the join flow's picker.

import { ORGANIZATION_PICK_LIMIT } from '@/lib/data/types';

/** The same minimum the Directory search uses (SPEC 5.4). */
export const JOIN_SEARCH_MIN_LENGTH = 2;
/** Longer input is cut, so a pasted paragraph never reaches the database. */
export const JOIN_SEARCH_MAX_LENGTH = 100;
export const JOIN_SEARCH_LIMIT = ORGANIZATION_PICK_LIMIT;

/** The trimmed term to search for, or null when it is too short. */
export function joinSearchTerm(raw: string | null | undefined): string | null {
  const term = (raw ?? '').trim().slice(0, JOIN_SEARCH_MAX_LENGTH).trim();
  return term.length >= JOIN_SEARCH_MIN_LENGTH ? term : null;
}

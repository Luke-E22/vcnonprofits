// After an admin saves the Donor Match settings, the next quiz served by this server instance reads
// the candidates afresh instead of reusing the copy SupabaseDataSource keeps for up to
// MATCH_CANDIDATES_TTL_MS (src/lib/data/supabase.ts). The preview backend keeps no copy, so there
// is nothing to forget there. Other server instances keep theirs until it expires.

import 'server-only';

import { data } from '@/lib/data';

/** A data source that keeps the Donor Match candidates between quizzes. */
interface KeepsMatchCandidates {
  invalidateMatchCandidates(): void;
}

function keepsMatchCandidates(source: unknown): source is KeepsMatchCandidates {
  return (
    typeof source === 'object' &&
    source !== null &&
    typeof (source as Partial<KeepsMatchCandidates>).invalidateMatchCandidates === 'function'
  );
}

/**
 * Forget the cached Donor Match candidates when the data source keeps any. True when it did.
 * Never throws: the settings are already saved, and an expired copy is read again anyway.
 */
export function forgetMatchCandidates(source: unknown = data): boolean {
  if (!keepsMatchCandidates(source)) return false;
  try {
    source.invalidateMatchCandidates();
    return true;
  } catch {
    return false;
  }
}

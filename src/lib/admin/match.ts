// Donor Match reads for the admin (SPEC 5.12, 6.6): the settings rows, the candidates from the
// match_candidates rpc, one saved quiz result, and the last saved results for the distribution.

import 'server-only';

import { isUuid } from '@/lib/data/shared';
import { readMatchCandidates } from '@/lib/data/supabase';
import type { OrgCandidate } from '@/lib/match/types';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';
import type { QuizResult } from '@/lib/supabase/types';

import { DISTRIBUTION_SAMPLE_SIZE, type StoredQuizResult } from './distribution';
import { ADMIN_SETTING_KEYS, settingsFromRows, type AdminSettingsValues } from './settings';

export async function readAdminSettings(admin: AdminSupabaseClient): Promise<AdminSettingsValues> {
  const { data, error } = await admin
    .from('settings')
    .select('key, value')
    .in('key', ADMIN_SETTING_KEYS);
  if (error) throw new Error(`Could not read the settings: ${error.message}`);
  return settingsFromRows((data ?? []) as Array<{ key: string; value: unknown }>);
}

/**
 * Every organization Donor Match scores, read exactly as /api/match reads them
 * (readMatchCandidates): match_candidates in pages by id, past PostgREST's max rows (1000 on a
 * hosted project, against 3,291 candidates in the October 2026 file), with the verified flag that
 * breaks ties read beside it through the service role client. The preview and the Featured score
 * distribution therefore rank the same set, in the same order, that donors get.
 */
export async function readCandidates(admin: AdminSupabaseClient): Promise<OrgCandidate[]> {
  try {
    return await readMatchCandidates(admin, async () => admin);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not read the Donor Match candidates: ${reason}`);
  }
}

export async function readQuizResult(
  admin: AdminSupabaseClient,
  id: string,
): Promise<QuizResult | null> {
  if (!isUuid(id)) return null;
  const { data, error } = await admin.from('quiz_results').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(`Could not read the quiz result: ${error.message}`);
  return (data as QuizResult | null) ?? null;
}

export async function readRecentResults(admin: AdminSupabaseClient): Promise<StoredQuizResult[]> {
  const { data, error } = await admin
    .from('quiz_results')
    .select('answers, donor_vector, featured_org_ids')
    .order('created_at', { ascending: false })
    .limit(DISTRIBUTION_SAMPLE_SIZE);
  if (error) throw new Error(`Could not read recent quiz results: ${error.message}`);
  return (data ?? []) as StoredQuizResult[];
}

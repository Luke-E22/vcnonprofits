// Donor Match reads for the admin (SPEC 5.12, 6.6): the settings rows, the candidates from the
// match_candidates rpc, one saved quiz result, and the last saved results for the distribution.

import 'server-only';

import { isUuid, toOrgCandidate } from '@/lib/data/shared';
import type { OrgCandidate } from '@/lib/match/types';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';
import type { MatchCandidate, QuizResult } from '@/lib/supabase/types';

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

export async function readCandidates(admin: AdminSupabaseClient): Promise<OrgCandidate[]> {
  const { data, error } = await admin.rpc('match_candidates');
  if (error) throw new Error(`Could not read the Donor Match candidates: ${error.message}`);
  return ((data ?? []) as MatchCandidate[]).map((row) => toOrgCandidate(row, row.featured_active));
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

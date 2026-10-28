// The stats.extra settings row for the Sector numbers admin (SPEC 5.8, 5.12). It is read with the
// same reader About uses (extraStatsFrom, which also takes the list wrapped in { value }), so the
// admin sees exactly the numbers About shows. Writes replace the whole list in one upsert of the
// single row; the admin check runs before any of this, in the page or the server action.

import 'server-only';

import { extraStatsFrom, STATS_SETTING_KEYS } from '@/lib/data/stats';
import type { ExtraStat } from '@/lib/data/types';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';

import { extraStatsVersion } from './extra-stats';

export const EXTRA_STATS_KEY = STATS_SETTING_KEYS.extra;

export interface StoredExtraStats {
  /** The numbers About shows, in order. */
  stats: ExtraStat[];
  /** Stored entries About leaves out because a label, number or source is missing. */
  dropped: number;
  /** extraStatsVersion of stats, which every row action sends back. */
  version: string;
}

/** How many entries the stored value holds, as a bare list or wrapped in { value }. */
function storedLength(raw: unknown): number {
  if (Array.isArray(raw)) return raw.length;
  if (raw && typeof raw === 'object' && 'value' in raw) {
    const value = (raw as { value: unknown }).value;
    if (Array.isArray(value)) return value.length;
  }
  return 0;
}

/** The stored stats.extra value as the admin screen shows it. */
export function storedExtraStats(raw: unknown): StoredExtraStats {
  const stats = extraStatsFrom(raw);
  return {
    stats,
    dropped: Math.max(0, storedLength(raw) - stats.length),
    version: extraStatsVersion(stats),
  };
}

export async function readExtraStats(admin: AdminSupabaseClient): Promise<StoredExtraStats> {
  const { data, error } = await admin
    .from('settings')
    .select('value')
    .eq('key', EXTRA_STATS_KEY)
    .maybeSingle();
  if (error) throw new Error(`Could not read the sector numbers: ${error.message}`);
  return storedExtraStats(data?.value);
}

/**
 * The settings row for a list: key stats.extra, the value a bare JSON array of { label, value,
 * source }. An empty list is written as [], since settings.value is not null.
 */
export function extraStatsRow(list: readonly ExtraStat[]) {
  return {
    key: EXTRA_STATS_KEY,
    value: list.map(({ label, value, source }) => ({ label, value, source })),
  };
}

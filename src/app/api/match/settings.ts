// The settings.match.* tunables (SPEC 4) as the scoring code wants them. A missing, malformed or
// out-of-range value falls back to DEFAULT_MATCH_SETTINGS key by key, so a bad admin edit can
// never empty the results or show an unlabeled Featured slot.

import { DEFAULT_MATCH_SETTINGS, type MatchSettings } from '@/lib/match';
import type { DataSource, PublicSettings } from '@/lib/data/types';

export const MATCH_SETTING_KEYS = [
  'match.results_count',
  'match.featured_max_slots',
  'match.featured_min_score',
  'match.city_penalty',
] as const;

/** Upper bound on results_count, so a saved result stays a short, readable list. */
export const MAX_RESULTS_COUNT = 10;

/** settings values are jsonb: a number, or a numeric string from a hand edit. */
function numberFrom(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function inRange(value: unknown, min: number, max: number): number | null {
  const parsed = numberFrom(value);
  return parsed !== null && parsed >= min && parsed <= max ? parsed : null;
}

function integerInRange(value: unknown, min: number, max: number): number | null {
  const parsed = inRange(value, min, max);
  return parsed !== null && Number.isInteger(parsed) ? parsed : null;
}

export function matchSettingsFrom(values: Readonly<PublicSettings>): MatchSettings {
  const fallback = DEFAULT_MATCH_SETTINGS;
  return {
    results_count:
      integerInRange(values['match.results_count'], 1, MAX_RESULTS_COUNT) ?? fallback.results_count,
    featured_max_slots:
      integerInRange(values['match.featured_max_slots'], 0, MAX_RESULTS_COUNT) ??
      fallback.featured_max_slots,
    featured_min_score:
      inRange(values['match.featured_min_score'], 0, 1) ?? fallback.featured_min_score,
    city_penalty: inRange(values['match.city_penalty'], 0, 1) ?? fallback.city_penalty,
  };
}

/** Read the tunables, or the defaults when the settings read fails. */
export async function readMatchSettings(
  source: Pick<DataSource, 'getPublicSettings'>,
): Promise<MatchSettings> {
  try {
    return matchSettingsFrom(await source.getPublicSettings(MATCH_SETTING_KEYS));
  } catch (error) {
    console.warn(
      '[match] Could not read settings.match.*, using the defaults:',
      error instanceof Error ? error.message : error,
    );
    return { ...DEFAULT_MATCH_SETTINGS };
  }
}

// Shape the settings.stats.* rows the seed writes (SPEC 7.5, src/lib/irs/summary.ts
// statsForSettings) into what the home page and About Stats render (SPEC 5.1, 5.8). A missing key
// becomes null, so the page shows two Stats instead of three and never a placeholder. Pure.

import {
  bmfSourceLine,
  citiesSourceLine,
  formatCount,
  revenueSourceLine,
  type AsOf,
} from '@/lib/irs/summary';

import type { ExtraStat, PublicSettings, StatsData } from './types';

/**
 * The settings keys statsForSettings writes, by the StatsData field each one fills, plus
 * stats.extra, the list an admin publishes for About (SPEC 5.8). settings_get takes an explicit
 * key list, so a stat an admin adds goes into that one list rather than a key of its own.
 */
export const STATS_SETTING_KEYS = {
  organizationsCount: 'stats.organizations_count',
  citiesCount: 'stats.cities_count',
  revenueSum: 'stats.revenue_sum',
  revenueCount: 'stats.revenue_count',
  asOf: 'stats.as_of',
  extra: 'stats.extra',
} as const;

export const STATS_KEYS: readonly string[] = Object.values(STATS_SETTING_KEYS);

interface StatEntry {
  value: unknown;
  source: string | null;
}

/**
 * A stats value as the seed stored it: either the bare value, or an object { value, source } that
 * carries the Stat's caption with it. Both shapes are read so the page never depends on which one
 * the seed chose.
 */
function readEntry(raw: unknown): StatEntry {
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && 'value' in raw) {
    const record = raw as { value: unknown; source?: unknown };
    return {
      value: record.value,
      source: typeof record.source === 'string' && record.source ? record.source : null,
    };
  }
  return { value: raw, source: null };
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function asText(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

/** One stats.extra entry as the admin stored it; null unless label, value and source are all there. */
function readExtraStat(raw: unknown): ExtraStat | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as { label?: unknown; value?: unknown; source?: unknown };
  const label = asText(record.label);
  const value =
    typeof record.value === 'number' && Number.isFinite(record.value)
      ? formatCount(record.value)
      : asText(record.value);
  const source = asText(record.source);
  if (!label || !value || !source) return null;
  return { label, value, source };
}

/** The admin's stats.extra list, as a bare array or wrapped in { value }. Entries missing a field are dropped. */
export function extraStatsFrom(raw: unknown): ExtraStat[] {
  const list = readEntry(raw).value;
  if (!Array.isArray(list)) return [];
  return list.map(readExtraStat).filter((stat): stat is ExtraStat => stat !== null);
}

/** "October 2026" back into { month, year }, or null for anything else. */
export function parseAsOf(label: string | null | undefined): AsOf | null {
  const match = /^([A-Za-z]+)\s+(\d{4})$/.exec((label ?? '').trim());
  if (!match) return null;
  return { month: match[1], year: Number(match[2]) };
}

export function statsFromSettings(settings: PublicSettings): StatsData {
  const organizations = readEntry(settings[STATS_SETTING_KEYS.organizationsCount]);
  const cities = readEntry(settings[STATS_SETTING_KEYS.citiesCount]);
  const revenueSum = readEntry(settings[STATS_SETTING_KEYS.revenueSum]);
  const revenueCount = readEntry(settings[STATS_SETTING_KEYS.revenueCount]);
  const asOfEntry = readEntry(settings[STATS_SETTING_KEYS.asOf]);

  const asOf = asText(asOfEntry.value);
  const parsedAsOf = parseAsOf(asOf);

  const organizationsCount = asNumber(organizations.value);
  const citiesCount = asNumber(cities.value);
  const revenueSumValue = asNumber(revenueSum.value);
  const revenueCountValue = asNumber(revenueCount.value);

  // A source stored with the value wins; otherwise the same line the seed would have written,
  // dated from stats.as_of. No date means no source, and a Stat without a source does not ship.
  const sourceFor = (
    value: number | null,
    stored: string | null,
    derive: (asOf: AsOf) => string,
  ): string | null => {
    if (value === null) return null;
    if (stored) return stored;
    return parsedAsOf ? derive(parsedAsOf) : null;
  };

  return {
    organizationsCount,
    citiesCount,
    revenueSum: revenueSumValue,
    revenueCount: revenueCountValue,
    asOf,
    sources: {
      organizationsCount: sourceFor(organizationsCount, organizations.source, bmfSourceLine),
      citiesCount: sourceFor(citiesCount, cities.source, citiesSourceLine),
      revenueSum: sourceFor(revenueSumValue, revenueSum.source, revenueSourceLine),
      revenueCount: sourceFor(revenueCountValue, revenueCount.source, revenueSourceLine),
    },
    extra: extraStatsFrom(settings[STATS_SETTING_KEYS.extra]),
  };
}

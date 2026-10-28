// The sector Stats the home hero and About show (SPEC 5.1, 5.8), built from data.getStats(). A
// figure without a value or without a source is left out, so the page shows two Stats instead of
// three and never a placeholder or an unsourced number (CLAUDE.md). Pure.

import type { StatProps } from '@/components/ui';
import type { StatsData } from '@/lib/data/types';
import { formatCount, formatMoney } from '@/lib/data/format';

/** A Stat that is safe to render: value, label and source are all present. */
export type SourcedStat = Required<StatProps>;

function sourced(value: string | null, label: string, source: string | null): SourcedStat | null {
  if (!value || !source) return null;
  return { value, label, source };
}

/**
 * The seed's figures: registered nonprofits, cities and, when the IRS file carried revenue,
 * the combined reported revenue of listed organizations. In that order.
 */
export function sectorStats(stats: StatsData): SourcedStat[] {
  const candidates = [
    sourced(
      stats.organizationsCount === null ? null : formatCount(stats.organizationsCount),
      'Registered nonprofits',
      stats.sources.organizationsCount,
    ),
    sourced(
      stats.citiesCount === null ? null : formatCount(stats.citiesCount),
      'Incorporated cities',
      stats.sources.citiesCount,
    ),
    sourced(
      stats.revenueSum === null ? null : formatMoney(stats.revenueSum),
      'Reported revenue of listed organizations',
      stats.sources.revenueSum,
    ),
  ];
  return candidates.filter((stat): stat is SourcedStat => stat !== null);
}

/** The seed's figures followed by every Stat an admin published (SPEC 5.8), for About. */
export function allSectorStats(stats: StatsData): SourcedStat[] {
  const extra = stats.extra
    .map((stat) => sourced(stat.value, stat.label, stat.source))
    .filter((stat): stat is SourcedStat => stat !== null);
  return [...sectorStats(stats), ...extra];
}

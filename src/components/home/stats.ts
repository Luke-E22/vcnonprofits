// The sector Stats the home hero and About show (SPEC 5.1, 5.8), built from data.getStats(). A
// figure without a value or without a source is left out, so the page shows two Stats instead of
// three and never a placeholder or an unsourced number (CLAUDE.md). Pure.

import type { StatProps } from '@/components/ui';
import type { StatsData } from '@/lib/data/types';
import { formatCount, formatMoney } from '@/lib/data/format';

/** A Stat that is safe to render: value, label and source are all present. */
export type SourcedStat = Required<StatProps>;

/**
 * The labels of the seed's figures. About keys each Stat by its label, so the Sector numbers admin
 * refuses an extra Stat that reuses one of these (src/app/admin/stats/actions.ts).
 */
export const SECTOR_STAT_LABELS = {
  organizations: 'Nonprofits drawn from IRS records',
  cities: 'Incorporated cities',
  revenue: 'Reported revenue of listed organizations',
} as const;

/** Every label sectorStats can show, whether or not its figure is there today. */
export const HOME_STAT_LABELS: readonly string[] = Object.values(SECTOR_STAT_LABELS);

function sourced(value: string | null, label: string, source: string | null): SourcedStat | null {
  if (!value || !source) return null;
  return { value, label, source };
}

/**
 * The seed's figures: nonprofits drawn from IRS records, cities and, when the IRS file carried
 * revenue, the combined reported revenue of listed organizations. In that order.
 */
export function sectorStats(stats: StatsData): SourcedStat[] {
  const candidates = [
    // The count is what the IRS import kept (only the subsections INCLUDE_SUBSECTIONS lists, with
    // county-line rows held for review), not every exempt organization the IRS registers in the
    // county. Nor is it the live Directory: the import summary does not drop an organization an
    // admin hides or merges later, which the Directory leaves out. So the label names the source.
    sourced(
      stats.organizationsCount === null ? null : formatCount(stats.organizationsCount),
      SECTOR_STAT_LABELS.organizations,
      stats.sources.organizationsCount,
    ),
    sourced(
      stats.citiesCount === null ? null : formatCount(stats.citiesCount),
      SECTOR_STAT_LABELS.cities,
      stats.sources.citiesCount,
    ),
    sourced(
      stats.revenueSum === null ? null : formatMoney(stats.revenueSum),
      SECTOR_STAT_LABELS.revenue,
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

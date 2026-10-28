import { Stat } from '@/components/ui';

import type { SourcedStat } from './stats';

/**
 * A row of sourced Stats. Every entry already carries its source (see stats.ts), so nothing here
 * can render an unsourced number. Inside a NavyBand the Stats take their on-navy styles.
 */
export interface SectorStatsProps {
  stats: readonly SourcedStat[];
  className?: string;
}

export function SectorStats({ stats, className }: SectorStatsProps) {
  if (stats.length === 0) return null;
  return (
    <ul
      className={['grid gap-space-4 sm:grid-cols-2 lg:grid-cols-3', className]
        .filter(Boolean)
        .join(' ')}
    >
      {stats.map((stat) => (
        <li key={stat.label} className="flex [&>.vcn-stat]:flex-1">
          <Stat value={stat.value} label={stat.label} source={stat.source} />
        </li>
      ))}
    </ul>
  );
}

import { describe, expect, it } from 'vitest';

import type { StatsData } from '@/lib/data/types';

import { allSectorStats, HOME_STAT_LABELS, SECTOR_STAT_LABELS, sectorStats } from './stats';

const SOURCE = 'Source: IRS Exempt Organizations Business Master File, October 2026';

function statsOf(overrides: Partial<StatsData> = {}): StatsData {
  return {
    organizationsCount: 3855,
    citiesCount: 10,
    revenueSum: 2_100_000_000,
    revenueCount: 2729,
    asOf: 'October 2026',
    sources: {
      organizationsCount: SOURCE,
      citiesCount: 'Source: incorporated cities of Ventura County, October 2026',
      revenueSum: 'Source: IRS EO BMF revenue field, October 2026',
      revenueCount: 'Source: IRS EO BMF revenue field, October 2026',
    },
    extra: [],
    ...overrides,
  };
}

describe('sectorStats', () => {
  it('labels its figures from HOME_STAT_LABELS, the labels the Sector numbers admin reserves', () => {
    expect(sectorStats(statsOf()).map((stat) => stat.label)).toEqual([...HOME_STAT_LABELS]);
    expect(HOME_STAT_LABELS).toEqual([
      SECTOR_STAT_LABELS.organizations,
      SECTOR_STAT_LABELS.cities,
      SECTOR_STAT_LABELS.revenue,
    ]);
  });

  it('formats the three seed figures in order with their sources', () => {
    expect(sectorStats(statsOf())).toEqual([
      { value: '3,855', label: 'Nonprofits drawn from IRS records', source: SOURCE },
      {
        value: '10',
        label: 'Incorporated cities',
        source: 'Source: incorporated cities of Ventura County, October 2026',
      },
      {
        value: '$2.1B',
        label: 'Reported revenue of listed organizations',
        source: 'Source: IRS EO BMF revenue field, October 2026',
      },
    ]);
  });

  it('drops a figure that has no value or no source', () => {
    const noRevenue = statsOf({ revenueSum: null });
    expect(sectorStats(noRevenue).map((stat) => stat.label)).toEqual([
      'Nonprofits drawn from IRS records',
      'Incorporated cities',
    ]);
    const unsourced = statsOf();
    unsourced.sources = { ...unsourced.sources, citiesCount: null };
    expect(sectorStats(unsourced).map((stat) => stat.label)).toEqual([
      'Nonprofits drawn from IRS records',
      'Reported revenue of listed organizations',
    ]);
    expect(
      sectorStats({ ...statsOf(), organizationsCount: null, citiesCount: null, revenueSum: null }),
    ).toEqual([]);
  });

  it('every Stat it returns carries a source', () => {
    for (const stat of allSectorStats(
      statsOf({ extra: [{ label: 'A', value: '1', source: 'S' }] }),
    )) {
      expect(stat.source).toBeTruthy();
    }
  });
});

describe('allSectorStats', () => {
  it('appends the Stats an admin published, keeping only sourced ones', () => {
    const stats = statsOf({
      extra: [
        {
          label: 'Example published figure',
          value: '12',
          source: 'Source: example source, October 2026',
        },
        { label: 'No source', value: '12', source: '' },
      ],
    });
    const labels = allSectorStats(stats).map((stat) => stat.label);
    expect(labels).toEqual([
      'Nonprofits drawn from IRS records',
      'Incorporated cities',
      'Reported revenue of listed organizations',
      'Example published figure',
    ]);
  });
});

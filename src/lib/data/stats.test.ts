import { describe, expect, it } from 'vitest';

import { extraStatsFrom, parseAsOf, statsFromSettings, STATS_KEYS } from './stats';

describe('STATS_KEYS', () => {
  it('names the five keys statsForSettings writes plus the admin list', () => {
    expect(STATS_KEYS).toEqual([
      'stats.organizations_count',
      'stats.cities_count',
      'stats.revenue_sum',
      'stats.revenue_count',
      'stats.as_of',
      'stats.extra',
    ]);
  });
});

describe('extraStatsFrom', () => {
  it('reads the admin list bare or wrapped in { value } and drops entries missing a field', () => {
    const entries = [
      {
        label: 'Verified members',
        value: 42,
        source: 'Source: VCN membership records, October 2026',
      },
      { label: 'Positions adopted', value: 'Two', source: 'Source: Board minutes, October 2026' },
      { label: 'No source', value: 7 },
      { label: 'No value', source: 'Source: x' },
      { value: 1, source: 'Source: no label' },
      'not an entry',
    ];
    const expected = [
      {
        label: 'Verified members',
        value: '42',
        source: 'Source: VCN membership records, October 2026',
      },
      { label: 'Positions adopted', value: 'Two', source: 'Source: Board minutes, October 2026' },
    ];
    expect(extraStatsFrom(entries)).toEqual(expected);
    expect(extraStatsFrom({ value: entries, source: 'ignored' })).toEqual(expected);
    expect(extraStatsFrom(undefined)).toEqual([]);
    expect(extraStatsFrom('nope')).toEqual([]);
    expect(extraStatsFrom({ label: 'x', value: 1, source: 'y' })).toEqual([]);
  });

  it('formats a numeric value as a count', () => {
    expect(extraStatsFrom([{ label: 'A', value: 1234567, source: 'S' }])[0].value).toBe(
      '1,234,567',
    );
  });
});

describe('parseAsOf', () => {
  it('reads a month and year label', () => {
    expect(parseAsOf('October 2026')).toEqual({ month: 'October', year: 2026 });
    expect(parseAsOf(' October 2026 ')).toEqual({ month: 'October', year: 2026 });
    expect(parseAsOf('2026-10')).toBeNull();
    expect(parseAsOf(null)).toBeNull();
  });
});

describe('statsFromSettings', () => {
  it('shapes bare values and derives the source lines from stats.as_of', () => {
    const stats = statsFromSettings({
      'stats.organizations_count': 4512,
      'stats.cities_count': 10,
      'stats.revenue_sum': 2_100_000_000,
      'stats.revenue_count': 1800,
      'stats.as_of': 'October 2026',
    });
    expect(stats).toEqual({
      organizationsCount: 4512,
      citiesCount: 10,
      revenueSum: 2_100_000_000,
      revenueCount: 1800,
      asOf: 'October 2026',
      sources: {
        organizationsCount: 'Source: IRS Exempt Organizations Business Master File, October 2026',
        citiesCount: 'Source: incorporated cities of Ventura County, October 2026',
        revenueSum: 'Source: IRS EO BMF revenue field, October 2026',
        revenueCount: 'Source: IRS EO BMF revenue field, October 2026',
      },
      extra: [],
    });
  });

  it('carries the admin list through as extra', () => {
    const stats = statsFromSettings({
      'stats.extra': [{ label: 'Verified members', value: 42, source: 'Source: records' }],
    });
    expect(stats.extra).toEqual([
      { label: 'Verified members', value: '42', source: 'Source: records' },
    ]);
  });

  it('prefers a source stored beside the value', () => {
    const stats = statsFromSettings({
      'stats.organizations_count': { value: 4512, source: 'Source: stored line' },
      'stats.as_of': { value: 'October 2026', source: 'Source: stored line' },
    });
    expect(stats.organizationsCount).toBe(4512);
    expect(stats.sources.organizationsCount).toBe('Source: stored line');
    expect(stats.asOf).toBe('October 2026');
  });

  it('returns null fields for missing keys so the page can show two Stats instead of three', () => {
    const stats = statsFromSettings({
      'stats.organizations_count': 4512,
      'stats.cities_count': 10,
      'stats.as_of': 'October 2026',
    });
    expect(stats.revenueSum).toBeNull();
    expect(stats.revenueCount).toBeNull();
    expect(stats.sources.revenueSum).toBeNull();
    expect(stats.sources.revenueCount).toBeNull();
    expect(stats.organizationsCount).toBe(4512);
  });

  it('has no source without a date, so an unsourced number cannot ship', () => {
    const stats = statsFromSettings({ 'stats.organizations_count': 4512 });
    expect(stats.organizationsCount).toBe(4512);
    expect(stats.asOf).toBeNull();
    expect(stats.sources.organizationsCount).toBeNull();
  });

  it('reads numeric strings and ignores values that are not numbers', () => {
    const stats = statsFromSettings({
      'stats.organizations_count': '4512',
      'stats.cities_count': 'ten',
      'stats.revenue_sum': Number.NaN,
      'stats.as_of': 2026,
    });
    expect(stats.organizationsCount).toBe(4512);
    expect(stats.citiesCount).toBeNull();
    expect(stats.revenueSum).toBeNull();
    expect(stats.asOf).toBe('2026');
  });

  it('is all null for an empty record', () => {
    expect(statsFromSettings({})).toEqual({
      organizationsCount: null,
      citiesCount: null,
      revenueSum: null,
      revenueCount: null,
      asOf: null,
      sources: {
        organizationsCount: null,
        citiesCount: null,
        revenueSum: null,
        revenueCount: null,
      },
      extra: [],
    });
  });
});

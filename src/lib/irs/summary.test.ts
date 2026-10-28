import { describe, expect, it } from 'vitest';
import {
  bmfSourceLine,
  citiesSourceLine,
  formatMoney,
  formatSummary,
  revenueSourceLine,
  statsForSettings,
  summarize,
  type SummaryInput,
} from './summary';

const AS_OF = { month: 'October', year: 2026 };

const ORGS: SummaryInput[] = [
  {
    city_normalized: 'Ventura',
    subsection: '03',
    donor_match_eligible: true,
    revenue_amount: 1_916_153,
  },
  {
    city_normalized: 'Ventura',
    subsection: '03',
    donor_match_eligible: true,
    revenue_amount: null,
  },
  {
    city_normalized: 'Oxnard',
    subsection: '04',
    donor_match_eligible: false,
    revenue_amount: 50_000,
  },
  { city_normalized: null, subsection: null, donor_match_eligible: false, revenue_amount: 0 },
  {
    city_normalized: 'Ojai Valley',
    subsection: '03',
    donor_match_eligible: true,
    revenue_amount: 12_000_000,
    cause_areas: ['arts_culture', 'youth'],
  },
];

describe('summarize', () => {
  it('counts by city, subsection, cause area and eligibility and sums revenue', () => {
    const summary = summarize(ORGS);
    expect(summary.total).toBe(5);
    expect(summary.byCity).toEqual({
      Ventura: 2,
      Oxnard: 1,
      'Unmatched place': 1,
      'Ojai Valley': 1,
    });
    expect(summary.bySubsection).toEqual({ '03': 3, '04': 1, unknown: 1 });
    expect(summary.byCauseArea).toEqual({ 'Arts and culture': 1, Youth: 1 });
    expect(summary.byDonorMatchEligible).toEqual({ eligible: 3, ineligible: 2 });
    expect(summary.revenueSum).toBe(13_966_153);
    expect(summary.revenueCount).toBe(4);
  });

  it('handles an empty import', () => {
    const summary = summarize([]);
    expect(summary.total).toBe(0);
    expect(summary.revenueSum).toBe(0);
    expect(summary.revenueCount).toBe(0);
  });
});

describe('formatMoney', () => {
  it('writes money the way BRAND.md does', () => {
    expect(formatMoney(2_104_556_789)).toBe('$2.1B');
    expect(formatMoney(412_600_000)).toBe('$412.6M');
    expect(formatMoney(49_500)).toBe('$49,500');
    expect(formatMoney(0)).toBe('$0');
    expect(formatMoney(-1_500)).toBe('-$1,500');
  });
});

describe('formatSummary', () => {
  const text = formatSummary(summarize(ORGS), AS_OF);

  it('ends with the source line SPEC 7.5 wants', () => {
    const lines = text.split('\n');
    expect(lines[lines.length - 1]).toBe(
      'Source: IRS Exempt Organizations Business Master File, October 2026',
    );
  });

  it('lists the counts in a quotable block', () => {
    expect(text).toContain('Organizations imported: 5');
    expect(text).toContain('  Ventura: 2');
    expect(text).toContain('  Unmatched place: 1');
    expect(text).toContain('  501(c)(3): 3');
    expect(text).toContain('  501(c)(4): 1');
    expect(text).toContain('  No subsection code: 1');
    expect(text).toContain('  Arts and culture: 1');
    expect(text).toContain('Donor Match eligible: 3 of 5 (not eligible: 2)');
    expect(text).toContain(
      'Reported revenue: $14.0M ($13,966,153) across 4 organizations with a revenue amount in the file',
    );
  });

  it('follows the voice rules', () => {
    expect(text).not.toContain(String.fromCharCode(0x2014));
    expect(text).not.toContain('!');
    expect(text).not.toMatch(/\busers\b/i);
  });

  it('says when revenue is not available', () => {
    const none = formatSummary(summarize([ORGS[1]]), AS_OF);
    expect(none).toContain('Reported revenue: not available in this extract');
  });
});

describe('statsForSettings', () => {
  it('writes the rows the home page Stats read, each with a source', () => {
    const rows = statsForSettings(summarize(ORGS), AS_OF);
    expect(rows.map((row) => row.key)).toEqual([
      'stats.organizations_count',
      'stats.cities_count',
      'stats.revenue_sum',
      'stats.revenue_count',
      'stats.as_of',
    ]);
    const byKey = Object.fromEntries(rows.map((row) => [row.key, row]));
    expect(byKey['stats.organizations_count'].value).toBe(5);
    expect(byKey['stats.organizations_count'].source).toBe(bmfSourceLine(AS_OF));
    expect(byKey['stats.cities_count'].value).toBe(10);
    expect(byKey['stats.cities_count'].source).toBe(
      'Source: incorporated cities of Ventura County, October 2026',
    );
    expect(byKey['stats.revenue_sum'].value).toBe(13_966_153);
    expect(byKey['stats.revenue_sum'].source).toBe(revenueSourceLine(AS_OF));
    expect(byKey['stats.revenue_count'].value).toBe(4);
    expect(byKey['stats.as_of'].value).toBe('October 2026');
    for (const row of rows) expect(row.source).toMatch(/^Source: .*, October 2026$/);
  });

  it('leaves out the revenue rows when no organization has a revenue amount (SPEC 5.1)', () => {
    for (const orgs of [[], [ORGS[1]]]) {
      const rows = statsForSettings(summarize(orgs), AS_OF);
      expect(rows.map((row) => row.key)).toEqual([
        'stats.organizations_count',
        'stats.cities_count',
        'stats.as_of',
      ]);
      expect(rows.some((row) => row.value === 0 && row.key.startsWith('stats.revenue'))).toBe(
        false,
      );
    }
    expect(statsForSettings(summarize([]), AS_OF)[0].value).toBe(0);
  });

  it('counts a reported zero as a revenue amount so the rows are written', () => {
    const rows = statsForSettings(summarize([ORGS[3]]), AS_OF);
    const byKey = Object.fromEntries(rows.map((row) => [row.key, row]));
    expect(byKey['stats.revenue_sum'].value).toBe(0);
    expect(byKey['stats.revenue_count'].value).toBe(1);
  });

  it('writes source lines in the BRAND.md form', () => {
    expect(bmfSourceLine(AS_OF)).toBe(
      'Source: IRS Exempt Organizations Business Master File, October 2026',
    );
    expect(revenueSourceLine(AS_OF)).toBe('Source: IRS EO BMF revenue field, October 2026');
    expect(citiesSourceLine(AS_OF)).toBe(
      'Source: incorporated cities of Ventura County, October 2026',
    );
  });
});

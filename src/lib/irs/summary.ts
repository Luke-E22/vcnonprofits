// The first-run summary (SPEC 7.5): a quotable text block with its source line, and the
// settings.stats.* rows the home page Stats read, so every public number is generated, not typed.

import { causeLabel } from '@/data/cause-areas';
import { CITIES } from '@/data/cities';
import { subsectionSection } from '@/data/irs-codes';
import type { IrsOrganization } from './map-row';

/** The month and year of the BMF extract, for example { month: 'October', year: 2026 }. */
export interface AsOf {
  month: string;
  year: number;
}

export interface ImportSummary {
  total: number;
  /** Count by city_normalized; rows without one are under UNMATCHED_PLACE. */
  byCity: Record<string, number>;
  /** Count by IRS subsection code ('03' and so on). */
  bySubsection: Record<string, number>;
  /** Count by cause area label, when the seed script has added cause_areas; empty otherwise. */
  byCauseArea: Record<string, number>;
  byDonorMatchEligible: { eligible: number; ineligible: number };
  /** Sum of revenue_amount where the file has one. */
  revenueSum: number;
  /** How many organizations had a revenue_amount in the file, a reported zero included. */
  revenueCount: number;
}

export type SummaryInput = Pick<
  IrsOrganization,
  'city_normalized' | 'subsection' | 'donor_match_eligible' | 'revenue_amount' | 'cause_areas'
>;

export const UNMATCHED_PLACE = 'Unmatched place';
const UNKNOWN_SUBSECTION = 'unknown';

export const BMF_SOURCE_NAME = 'IRS Exempt Organizations Business Master File';

function increment(counts: Record<string, number>, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

/** Count organizations by city, subsection, cause area and eligibility, and sum revenue. */
export function summarize(orgs: Iterable<SummaryInput>): ImportSummary {
  const summary: ImportSummary = {
    total: 0,
    byCity: {},
    bySubsection: {},
    byCauseArea: {},
    byDonorMatchEligible: { eligible: 0, ineligible: 0 },
    revenueSum: 0,
    revenueCount: 0,
  };
  for (const org of orgs) {
    summary.total += 1;
    increment(summary.byCity, org.city_normalized ?? UNMATCHED_PLACE);
    increment(summary.bySubsection, org.subsection ?? UNKNOWN_SUBSECTION);
    for (const cause of org.cause_areas ?? []) increment(summary.byCauseArea, causeLabel(cause));
    if (org.donor_match_eligible) summary.byDonorMatchEligible.eligible += 1;
    else summary.byDonorMatchEligible.ineligible += 1;
    if (typeof org.revenue_amount === 'number' && Number.isFinite(org.revenue_amount)) {
      summary.revenueSum += org.revenue_amount;
      summary.revenueCount += 1;
    }
  }
  return summary;
}

/** "October 2026" */
export function asOfLabel(asOf: AsOf): string {
  return `${asOf.month} ${asOf.year}`;
}

/** The source line for organization counts. */
export function bmfSourceLine(asOf: AsOf): string {
  return `Source: ${BMF_SOURCE_NAME}, ${asOfLabel(asOf)}`;
}

/** The source line for revenue figures (SPEC 5.1). */
export function revenueSourceLine(asOf: AsOf): string {
  return `Source: IRS EO BMF revenue field, ${asOfLabel(asOf)}`;
}

/** The source line for the count of incorporated cities, dated like every other Stat (BRAND.md). */
export function citiesSourceLine(asOf: AsOf): string {
  return `Source: incorporated cities of Ventura County, ${asOfLabel(asOf)}`;
}

const integer = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** Whole numbers with thousands separators: 4,512. */
export function formatCount(value: number): string {
  return integer.format(value);
}

/** Money the way BRAND.md writes it: "$2.1B", "$412.6M", "$49,500", never "49.5K". */
export function formatMoney(amount: number): string {
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(amount);
  if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(1)}B`;
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  return `${sign}$${integer.format(abs)}`;
}

function sortedEntries(counts: Record<string, number>): [string, number][] {
  return Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

function subsectionName(code: string): string {
  if (code === UNKNOWN_SUBSECTION) return 'No subsection code';
  return subsectionSection(code) ?? `Subsection ${code}`;
}

/** The quotable text block, ending with the BMF source line. */
export function formatSummary(summary: ImportSummary, asOf: AsOf): string {
  const lines: string[] = [];
  lines.push(`Ventura County nonprofits in the ${BMF_SOURCE_NAME}, ${asOfLabel(asOf)}`);
  lines.push(`Organizations imported: ${formatCount(summary.total)}`);
  lines.push('By city:');
  for (const [city, count] of sortedEntries(summary.byCity)) {
    lines.push(`  ${city}: ${formatCount(count)}`);
  }
  if (Object.keys(summary.byCauseArea).length > 0) {
    lines.push('By cause area:');
    for (const [cause, count] of sortedEntries(summary.byCauseArea)) {
      lines.push(`  ${cause}: ${formatCount(count)}`);
    }
  }
  lines.push('By subsection:');
  for (const [code, count] of sortedEntries(summary.bySubsection)) {
    lines.push(`  ${subsectionName(code)}: ${formatCount(count)}`);
  }
  const { eligible, ineligible } = summary.byDonorMatchEligible;
  lines.push(
    `Donor Match eligible: ${formatCount(eligible)} of ${formatCount(summary.total)} (not eligible: ${formatCount(ineligible)})`,
  );
  if (summary.revenueCount > 0) {
    lines.push(
      `Reported revenue: ${formatMoney(summary.revenueSum)} ($${formatCount(summary.revenueSum)}) across ${formatCount(summary.revenueCount)} organizations with a revenue amount in the file`,
    );
  } else {
    lines.push('Reported revenue: not available in this extract');
  }
  lines.push(bmfSourceLine(asOf));
  return lines.join('\n');
}

export interface SettingsStatRow {
  /** The settings key, for example 'stats.organizations_count'. */
  key: string;
  value: string | number;
  /** The caption the Stat shows beneath the number. */
  source: string;
}

/**
 * The settings rows the home page and About Stats read (SPEC 5.1, 5.8, 7.5). The revenue rows are
 * written only when at least one organization has a revenue amount, so a home page without them
 * shows two Stats and never a $0 placeholder (SPEC 5.1).
 */
export function statsForSettings(summary: ImportSummary, asOf: AsOf): SettingsStatRow[] {
  const rows: SettingsStatRow[] = [
    { key: 'stats.organizations_count', value: summary.total, source: bmfSourceLine(asOf) },
    { key: 'stats.cities_count', value: CITIES.length, source: citiesSourceLine(asOf) },
  ];
  if (summary.revenueCount > 0) {
    rows.push(
      { key: 'stats.revenue_sum', value: summary.revenueSum, source: revenueSourceLine(asOf) },
      { key: 'stats.revenue_count', value: summary.revenueCount, source: revenueSourceLine(asOf) },
    );
  }
  rows.push({ key: 'stats.as_of', value: asOfLabel(asOf), source: bmfSourceLine(asOf) });
  return rows;
}

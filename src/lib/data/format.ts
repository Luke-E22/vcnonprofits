// Small pure formatting helpers pages use with DataSource results. Safe to import from client
// components: nothing here touches Supabase, the file system or server-only modules. Dates follow
// design/BRAND.md: "Oct 24, 2026" on cards, "October 24, 2026" in running text. Money and counts
// come from src/lib/irs/summary.ts so the seed summary and the pages format a number the same way.

import type { NewsItemProps } from '@/components/ui/NewsItem';
import type { OrgCardProps } from '@/components/ui/OrgCard';
import { site } from '@/config/site';
import { causeLabel } from '@/data/cause-areas';
import { isRevenueBand, revenueBandLabel } from '@/data/revenue-bands';
import { formatEin } from '@/lib/irs/normalize';
import { formatCount, formatMoney } from '@/lib/irs/summary';

import { hasStoryPage } from './shared';
import type { NewsItemWithOrg, OrgCardData } from './types';

export { formatCount, formatEin, formatMoney };

/** Dates on the site are shown in Ventura County's time zone, whatever the server runs in. */
export const SITE_TIME_ZONE = 'America/Los_Angeles';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A date input as a Date plus the zone to format it in. A bare calendar date such as a policy
 * deadline ("2026-10-24") is a day, not an instant, so it is formatted in UTC to keep that day.
 * Timestamps are shown in SITE_TIME_ZONE. Blank and invalid input come back null.
 */
function toDateInZone(
  input: string | Date | null | undefined,
): { date: Date; timeZone: string } | null {
  if (input === null || input === undefined || input === '') return null;
  if (typeof input === 'string' && DATE_ONLY.test(input)) {
    const date = new Date(`${input}T00:00:00Z`);
    return Number.isNaN(date.getTime()) ? null : { date, timeZone: 'UTC' };
  }
  const date = input instanceof Date ? input : new Date(input);
  return Number.isNaN(date.getTime()) ? null : { date, timeZone: SITE_TIME_ZONE };
}

function formatDate(input: string | Date | null | undefined, month: 'short' | 'long'): string {
  const resolved = toDateInZone(input);
  if (!resolved) return '';
  return new Intl.DateTimeFormat('en-US', {
    month,
    day: 'numeric',
    year: 'numeric',
    timeZone: resolved.timeZone,
  }).format(resolved.date);
}

/** "Oct 24, 2026", for cards and metadata rows. Empty for blank or invalid input. */
export function formatDateCard(input: string | Date | null | undefined): string {
  return formatDate(input, 'short');
}

/** "October 24, 2026", for running text. Empty for blank or invalid input. */
export function formatDateLong(input: string | Date | null | undefined): string {
  return formatDate(input, 'long');
}

/**
 * The revenue metadata label for a card or profile: "Revenue $1M to $5M", "Small organization",
 * or "Revenue unknown" for a missing band (SPEC 7.3: never a guess).
 */
export function formatRevenueBandMeta(band: string | null | undefined): string {
  return revenueBandLabel(isRevenueBand(band) ? band : null);
}

/** How many cause Tags an OrgCard shows. */
export const ORG_CARD_CAUSE_LIMIT = 3;

/** OrgCard props from a search row or a full organizations row. */
export function orgToCardProps(org: OrgCardData): OrgCardProps {
  return {
    name: org.name,
    city: org.city_normalized ?? undefined,
    revenueBand: formatRevenueBandMeta(org.revenue_band),
    causes: org.cause_areas.slice(0, ORG_CARD_CAUSE_LIMIT).map(causeLabel),
    mission: org.mission ?? undefined,
    verified: org.verified,
    featured: org.featured,
    href: `/directory/${org.slug}`,
  };
}

/**
 * NewsItem props from a feed row. The source is the coalition's name for a coalition announcement
 * and the organization's name for anything else. A member or RSS item never goes out under the
 * coalition's name: the data layer leaves out one whose organization is hidden, and if one reaches
 * this function anyway its source is left empty. Member and coalition stories link to
 * /news/[slug]; RSS items open the source in a new tab (SPEC 5.6).
 */
export function newsToItemProps(item: NewsItemWithOrg): NewsItemProps {
  const external = item.external || item.source === 'rss';
  const href = external
    ? (item.url ?? undefined)
    : hasStoryPage(item)
      ? `/news/${item.slug}`
      : undefined;
  return {
    source: item.source === 'coalition' ? site.name : (item.organization?.name ?? ''),
    date: item.published_at ? formatDateCard(item.published_at) || undefined : undefined,
    headline: item.headline,
    excerpt: item.excerpt ?? undefined,
    href,
    external: external || undefined,
    category: item.category ?? undefined,
    featured: item.featured || undefined,
  };
}

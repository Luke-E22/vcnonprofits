// Turn one classified IRS EO BMF row into the organizations columns the file can fill (SPEC 4,
// 6.4, 7.3), split by what the monthly refresh may write.
//
// Refresh contract (SPEC 7.4; CLAUDE.md: never overwrite member-edited fields during an IRS
// refresh). The first import inserts the whole IrsOrganization. A later run upserts by EIN and
// writes only IRS_REFRESH_COLUMNS, which refreshFields() picks out. The slug is stable after the
// first write (SPEC 4). donor_match_eligible is computed from the IRS classification codes on first
// insert and is member-editable and admin-settable afterwards. The refresh only ever turns it off,
// when the file reclassifies an organization out of Donor Match (donorMatchTurnsOff in
// run-import.ts), and never turns it on over a member opt-out or an admin decision. The IRS status
// is not part of it: Donor Match also requires irs_status 'active' (SPEC 6.6, match_candidates),
// so a revoked or unknown organization is left out while it is not active and comes back with its
// flag intact when a later file lists it as active again.
// cities_served, countywide, cause_areas and match_vector are never set here: the first two keep
// their database defaults (empty and false) until a member fills them in, because an empty
// cities_served means unknown and city_normalized stands in for it; the last two come from
// src/lib/match in the seed script, on first insert only.

import {
  GRANTMAKING_NTEE_GROUP,
  irsStatusFrom,
  isCharity,
  isPrivateFoundation,
  nteeMajorGroup,
  type IrsStatus,
} from '@/data/irs-codes';
import { revenueBand, type RevenueBand } from '@/data/revenue-bands';
import type { RowClassification } from './county-filter';
import {
  baseSlug,
  digitsEin,
  displayName,
  nullIfEmpty,
  parseAmount,
  rulingYear,
} from './normalize';
import type { BmfRow } from './parse-bmf';

/** The columns the IRS file fills and the monthly refresh may overwrite on every run (SPEC 7.4). */
export interface IrsRefreshFields {
  /** Nine digits, no dash. */
  ein: string;
  name: string;
  sort_name: string | null;
  street: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  city_normalized: string | null;
  ntee_code: string | null;
  subsection: string | null;
  foundation_code: string | null;
  /** REVENUE_AMT as reported, a zero included; null only when the field is blank. */
  revenue_amount: number | null;
  revenue_band: RevenueBand | null;
  ruling_year: number | null;
  irs_status: IrsStatus;
  source: 'irs_bmf';
  /** ISO timestamp of the BMF file the row came from. */
  irs_last_seen_at: string;
}

/** The columns written on first insert only. The refresh never touches them. */
export interface IrsFirstInsertFields {
  /** The base slug; the seed script appends a short EIN suffix only on collision. */
  slug: string;
  /**
   * From the IRS classification codes on first insert; members opt out and admins override
   * afterwards. The refresh turns it off only on a reclassification out of Donor Match.
   */
  donor_match_eligible: boolean;
  /** Set by the seed script from src/lib/match, never here. */
  cause_areas?: string[];
  /** Set by the seed script from src/lib/match, never here. */
  match_vector?: Record<string, number>;
}

export interface IrsOrganization extends IrsRefreshFields, IrsFirstInsertFields {}

/**
 * The organizations columns the monthly refresh may upsert. Everything else is left as it is,
 * including the admin-only admin_hidden and merged_into (ADMIN_ONLY_ORGANIZATION_COLUMNS in
 * src/lib/supabase/types.ts), so an admin hide or merge survives every refresh.
 */
export const IRS_REFRESH_COLUMNS = [
  'ein',
  'name',
  'sort_name',
  'street',
  'city',
  'state',
  'zip',
  'city_normalized',
  'ntee_code',
  'subsection',
  'foundation_code',
  'revenue_amount',
  'revenue_band',
  'ruling_year',
  'irs_status',
  'source',
  'irs_last_seen_at',
] as const satisfies readonly (keyof IrsRefreshFields)[];

/**
 * The organizations columns the first import writes and refreshFields() leaves out. The refresh
 * sends the stored slug back unchanged (the upsert needs it for NOT NULL) and may turn
 * donor_match_eligible off, but never sets either from the file.
 */
export const IRS_FIRST_INSERT_COLUMNS = [
  'slug',
  'donor_match_eligible',
  'cause_areas',
  'match_vector',
] as const satisfies readonly (keyof IrsFirstInsertFields)[];

/** The subset of a mapped row that the monthly refresh may write (SPEC 7.4). */
export function refreshFields(org: IrsOrganization): IrsRefreshFields {
  return {
    ein: org.ein,
    name: org.name,
    sort_name: org.sort_name,
    street: org.street,
    city: org.city,
    state: org.state,
    zip: org.zip,
    city_normalized: org.city_normalized,
    ntee_code: org.ntee_code,
    subsection: org.subsection,
    foundation_code: org.foundation_code,
    revenue_amount: org.revenue_amount,
    revenue_band: org.revenue_band,
    ruling_year: org.ruling_year,
    irs_status: org.irs_status,
    source: org.source,
    irs_last_seen_at: org.irs_last_seen_at,
  };
}

export interface EligibilityFields {
  subsection: string | null;
  foundation_code: string | null;
  ntee_code: string | null;
}

/**
 * Donor Match eligibility from the IRS classification codes alone (SPEC 6.4, 7.3): false for
 * private foundations, for any subsection other than 03 and for NTEE major group T (grantmakers).
 * The IRS status is left out on purpose: Donor Match scores only irs_status 'active'
 * organizations anyway (SPEC 6.6), and a status test here would keep an organization first seen
 * as revoked or unknown out of Donor Match for good after the IRS lists it as active again.
 * Members can still opt out later; admins can override.
 */
export function isDonorMatchEligible(fields: EligibilityFields): boolean {
  if (!isCharity(fields.subsection)) return false;
  if (isPrivateFoundation(fields.foundation_code)) return false;
  if (nteeMajorGroup(fields.ntee_code) === GRANTMAKING_NTEE_GROUP) return false;
  return true;
}

function toIsoString(fileDate: Date | string): string {
  const date = fileDate instanceof Date ? fileDate : new Date(fileDate);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`rowToOrganization needs a valid file date, got ${String(fileDate)}`);
  }
  return date.toISOString();
}

/**
 * The organizations row for one kept BMF row.
 *
 * REVENUE_AMT is stored as reported (SPEC 7.3), a zero included. The file carries a zero for most
 * Form 990-N filers, which file no revenue line; the band for them still comes from the 990-N rule
 * in revenueBand, and the zero keeps size.small at 1 in Donor Match (SPEC 6.4), where a null would
 * mean size unknown. Only a blank field becomes null, which the UI shows as "Revenue unknown".
 */
export function rowToOrganization(
  row: BmfRow,
  classification: Pick<RowClassification, 'cityNormalized'>,
  fileDate: Date | string,
): IrsOrganization {
  const name = displayName(row.NAME);
  const city = nullIfEmpty(row.CITY);
  const cityNormalized = classification.cityNormalized;
  const subsection = nullIfEmpty(row.SUBSECTION);
  const foundationCode = nullIfEmpty(row.FOUNDATION);
  const nteeCode = nullIfEmpty(row.NTEE_CD);
  const irsStatus = irsStatusFrom(row.STATUS);
  const revenueAmount = parseAmount(row.REVENUE_AMT);

  return {
    ein: digitsEin(row.EIN),
    slug: baseSlug(name, cityNormalized ?? city),
    name,
    sort_name: nullIfEmpty(row.SORT_NAME) ? displayName(row.SORT_NAME) : null,
    street: nullIfEmpty(row.STREET) ? displayName(row.STREET) : null,
    city: city ? displayName(city) : null,
    state: nullIfEmpty(row.STATE)?.toUpperCase() ?? null,
    zip: nullIfEmpty(row.ZIP),
    city_normalized: cityNormalized,
    ntee_code: nteeCode,
    subsection,
    foundation_code: foundationCode,
    revenue_amount: revenueAmount,
    revenue_band: revenueBand(revenueAmount, row.FILING_REQ_CD),
    ruling_year: rulingYear(row.RULING),
    irs_status: irsStatus,
    donor_match_eligible: isDonorMatchEligible({
      subsection,
      foundation_code: foundationCode,
      ntee_code: nteeCode,
    }),
    source: 'irs_bmf',
    irs_last_seen_at: toIsoString(fileDate),
  };
}

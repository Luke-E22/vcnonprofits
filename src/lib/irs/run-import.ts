// The IRS import pipeline (SPEC 7, 13 Phase 1): stream the EO BMF California file, keep the
// Ventura County rows, map them to organizations, insert the new ones, refresh the existing ones
// and write the summary that the home page Stats read. One function, runImport, serves both the
// seed script (scripts/seed-irs.ts) and the monthly cron (src/app/api/cron/irs-refresh).
//
// Everything that touches the database goes through the ImportStore interface. SupabaseImportStore
// is the real one, built on a service role client the caller provides (this module never imports
// admin.ts, which is server-only, because the seed script runs outside Next.js). FakeImportStore
// keeps the same data in memory for tests. A dry run calls no store method at all and writes the
// data/fixtures files instead.
//
// Refresh contract (SPEC 7.4; CLAUDE.md hard rule): a first-time insert writes the whole row. An
// existing row receives only refreshFields() from map-row.ts plus the revenue provenance columns
// and its own stored slug, sent back unchanged, so mission, description, website, donate_url, logo,
// cause_areas, match_vector, cities_served, countywide, verified, featured and the founding partner
// flags are never overwritten and the slug never changes. The one exception is
// donor_match_eligible, which a refresh may turn off (never on) when the file reclassifies an
// organization out of Donor Match (SPEC 7.3: private foundations, grantmakers, subsections other
// than 03). A row whose source is 'manual' (the founding partners from seed.sql) keeps that source
// too, so it never joins the absent-from-file check. An admin hide or merge (admin_hidden,
// merged_into, the 20261028000100 migration) is never written by a refresh, so it outlives every
// run; the absent-from-file check may still mark a hidden row unknown, which the public never sees.
//
// Safety: a file that parses but yields far fewer county rows than the last one (a truncated
// download, a reorganized extract, a ZIP list edit) is refused before anything is written, so one
// bad run can never mark the Directory unknown or publish a zero Stat. Every run, refused or
// failed included, leaves an import_logs row.

import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';

import { CAUSE_KEYS, type CauseKey } from '@/data/cause-areas';
import { CITIES, type City } from '@/data/cities';
import type { MatchVector } from '@/lib/match/types';
import {
  CAUSE_AREA_MIN_WEIGHT,
  causeAreasFromNtee,
  FOUNDING_PARTNER_VECTORS,
  NEW_WEST_SYMPHONY_EIN,
  seedVectorFromNtee,
  SERRA_CROSS_CONSERVANCY_EIN,
  STARTUP_VENTURA_EIN,
} from '@/lib/match/vectors';
import type { Database, Json } from '@/lib/supabase/database.types';
import type {
  ImportLog,
  ImportReview,
  Organization,
  OrganizationInsert,
  OrganizationRevenueSource,
  TablesInsert,
} from '@/lib/supabase/types';
import { classifyRow } from './county-filter';
import { ensureBmfFile, type BmfFileInfo } from './download';
import {
  isDonorMatchEligible,
  refreshFields,
  rowToOrganization,
  type IrsOrganization,
  type IrsRefreshFields,
} from './map-row';
import { nullIfEmpty } from './normalize';
import { parseBmfFile, type BmfRow } from './parse-bmf';
import {
  bmfSourceLine,
  formatCount,
  formatSummary,
  statsForSettings,
  summarize,
  type AsOf,
  type ImportSummary,
  type SettingsStatRow,
} from './summary';

// ---------------------------------------------------------------------------
// Policy constants
// ---------------------------------------------------------------------------

/**
 * Subsection codes the Directory lists (SPEC 7.3). 03 is the default. 04 and 06 come in with
 * donor_match_eligible false (map-row sets it) and the "Not a charity" note on the profile, so the
 * coalition still counts them. Whether 04 and 06 appear at all is [CONFIRM] SPEC 14 item 3; the
 * whole choice sits in this one constant so it can be changed in one place.
 */
export const INCLUDE_SUBSECTIONS: ReadonlySet<string> = new Set(['03', '04', '06']);

/** Rows per database call in SupabaseImportStore. */
export const BATCH_SIZE = 500;

/**
 * The most characters one in.(...) filter may take once URL-encoded. Supabase's gateway refuses a
 * URL past 16 KB, and a slug list reaches that long before BATCH_SIZE does, so every in filter is
 * chunked by length as well as by count.
 */
export const FILTER_CHAR_BUDGET = 8000;

/** What one value adds to an encoded in.(...) list besides itself: the %2C between values. */
const FILTER_SEPARATOR_CHARS = 3;

/** Rows per page when SupabaseImportStore reads a whole column. */
const PAGE_SIZE = 1000;

/** How often the streaming parser reports progress, in file rows. */
const PROGRESS_EVERY = 50_000;

/**
 * A run is refused when the file keeps fewer county rows than this share of the organizations
 * the last file had (every irs_bmf row not already unknown). Month to month the BMF loses a few
 * percent at most, so a file under the line is a bad file, not a bad month.
 */
export const MIN_KEPT_SHARE = 0.9;

/** The FILING_REQ_CD of a Form 990-N filer, which reports no revenue line (IRS EO BMF definitions). */
export const FORM_990N_FILING_REQUIREMENT = '02';

export const FIXTURE_FILE_NAMES = {
  organizations: 'organizations.json',
  stats: 'stats.json',
  summary: 'import-summary.txt',
} as const;

/** Values from supabase/seed.sql that the dry run applies on top of the founding partners' IRS rows. */
export const FOUNDING_PARTNER_WEBSITES: Readonly<Record<string, string | null>> = {
  // Read from Luke's own orchestra site. [CONFIRM] SPEC 14 item 5 with Luke.
  [NEW_WEST_SYMPHONY_EIN]: 'https://newwestsymphony.org',
  // Confirmed by Luke on October 28, 2026; matches seed.sql.
  [STARTUP_VENTURA_EIN]: 'https://startupventura.com',
  // From Luke's own Serra Cross Park site, October 28, 2026; matches seed.sql.
  [SERRA_CROSS_CONSERVANCY_EIN]: 'https://serracrosspark.com',
};

/** Where a founding partner is matched: countywide, and the cities it serves. */
export interface FoundingPartnerReach {
  countywide: boolean;
  cities_served: readonly City[];
}

/**
 * Each founding partner's reach, as supabase/seed.sql writes it. New West Symphony and Startup
 * Ventura are countywide with all ten cities. Serra Cross Conservancy serves Ventura only and is
 * not countywide, so Donor Match features it only for donors in Ventura (Luke, October 28, 2026).
 */
export const FOUNDING_PARTNER_REACH: Readonly<Record<string, FoundingPartnerReach>> = {
  [NEW_WEST_SYMPHONY_EIN]: { countywide: true, cities_served: CITIES },
  [STARTUP_VENTURA_EIN]: { countywide: true, cities_served: CITIES },
  [SERRA_CROSS_CONSERVANCY_EIN]: { countywide: false, cities_served: ['Ventura'] },
};

/**
 * The reach applyFoundingPartner writes for an EIN. Every founding partner has an entry (a test
 * holds the keys to FOUNDING_PARTNER_VECTORS); one without an entry would get the narrowest reach,
 * not countywide and no listed cities, so a missing entry can never make an organization
 * countywide.
 */
export function foundingPartnerReach(ein: string): FoundingPartnerReach {
  return FOUNDING_PARTNER_REACH[ein] ?? { countywide: false, cities_served: [] };
}

/** The settings keys the breakdowns are written under (SPEC 7.5), beside statsForSettings' keys. */
export const BREAKDOWN_SETTING_KEYS = {
  byCity: 'stats.by_city',
  byCauseArea: 'stats.by_cause_area',
  bySubsection: 'stats.by_subsection',
} as const;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ImportMode = 'seed' | 'refresh';

/** The counts written to import_logs.counts (SPEC 7.4). A type alias so it is also a Json object. */
export type ImportCounts = {
  /** Organizations inserted for the first time. */
  new: number;
  /** Existing organizations whose refresh columns were written. */
  updated: number;
  /** Refresh only: organizations no longer in the file, set to irs_status 'unknown'. */
  dropped: number;
  /** Rows written to import_review: flagged rows with no earlier row for the same EIN and reason. */
  reviewed: number;
  /** County rows skipped because their subsection is not in INCLUDE_SUBSECTIONS. */
  skipped_subsection: number;
  /** Existing organizations whose status went from active to revoked in this file (SPEC 12). */
  revoked: number;
  /** Members emailed because their claimed profile was hidden this run (SPEC 12). */
  notified: number;
};

/** import_logs.counts as written: the counts plus every EIN hidden this run. */
export type ImportLogCounts = ImportCounts & { hidden_eins: string[] };

/** What the import reads about an organization that already exists. */
export interface ExistingOrganization {
  id: string;
  ein: string;
  slug: string;
  source: string;
  founding_partner: boolean;
  irs_status: string;
  revenue_source: string;
  revenue_tax_period: string | null;
  /** The stored IRS codes, so a reclassification out of Donor Match can be seen (SPEC 7.3). */
  subsection: string | null;
  foundation_code: string | null;
  ntee_code: string | null;
  donor_match_eligible: boolean;
}

/** The columns fetchExistingByEin reads, in the order SupabaseImportStore selects them. */
export const EXISTING_ORGANIZATION_COLUMNS = [
  'id',
  'ein',
  'slug',
  'source',
  'founding_partner',
  'irs_status',
  'revenue_source',
  'revenue_tax_period',
  'subsection',
  'foundation_code',
  'ntee_code',
  'donor_match_eligible',
] as const satisfies readonly (keyof ExistingOrganization)[];

/**
 * The organizations columns that are NOT NULL with no default (20261027000200_tables.sql). The
 * refresh writes through INSERT ... ON CONFLICT (ein) DO UPDATE, and Postgres checks NOT NULL on
 * the proposed row before it looks for the conflict, so every refresh row must carry all three
 * even though only the update branch runs.
 */
export const ORGANIZATION_REQUIRED_COLUMNS = ['ein', 'slug', 'name'] as const;

/** An organization with source 'irs_bmf', for the absent-from-file check and the sanity guard. */
export interface IrsListedOrganization {
  ein: string;
  irs_status: string;
}

/** An import_review row that already exists, so the same EIN and reason is not written twice. */
export interface ExistingReview {
  ein: string;
  reason: string | null;
}

/** A claimed organization and the email of the member who claimed it. */
export interface MemberContact {
  ein: string;
  name: string;
  email: string | null;
}

/** A claimed organization whose profile this run hid (SPEC 12: hidden and emailed, not deleted). */
export interface HiddenOrganization extends MemberContact {
  /** 'revoked' when the file carries a non-active status, 'unknown' when the file no longer lists it. */
  reason: 'revoked' | 'unknown';
}

export const REVENUE_COLUMNS = [
  'revenue_amount',
  'revenue_band',
  'revenue_source',
  'revenue_tax_period',
] as const;
export type RevenueColumn = (typeof REVENUE_COLUMNS)[number];

/** The refresh payload for one existing row: the IRS refresh columns plus the revenue provenance. */
export type OrganizationRefresh = IrsRefreshFields & {
  revenue_source: OrganizationRevenueSource;
  revenue_tax_period: string | null;
};

/** The refresh columns a row may keep as they are: the revenue provenance and the source. */
export type OptionalRefreshColumn = RevenueColumn | 'source';

/**
 * What updateRefreshFields receives. The revenue columns are left out when the stored revenue
 * came from a ProPublica filing at least as recent as the one in the IRS file (SPEC 7.1: the
 * latest from BMF or ProPublica wins). source is left out for a row seed.sql inserted as 'manual'.
 */
export type OrganizationRefreshUpdate = Omit<OrganizationRefresh, OptionalRefreshColumn> &
  Partial<Pick<OrganizationRefresh, OptionalRefreshColumn>>;

/**
 * One row as updateRefreshFields writes it: the refresh columns, the stored slug sent back
 * unchanged (ORGANIZATION_REQUIRED_COLUMNS), and donor_match_eligible false only when the file
 * takes the organization out of Donor Match (donorMatchTurnsOff).
 */
export type OrganizationRefreshRow = OrganizationRefreshUpdate & {
  slug: string;
  donor_match_eligible?: false;
};

/**
 * Every insertable organizations column, with none optional, so a first-time insert always sends
 * the same keys and the dry run can build a complete Row from it. The filing columns are the
 * exception: only apply_filing_enrichment writes them, and an insert that named them would fail on
 * a database without 20261110000100, which may reach production after this code.
 */
export type OrganizationSeedRow = Required<
  Omit<
    OrganizationInsert,
    | 'id'
    | 'search_tsv'
    | 'created_at'
    | 'updated_at'
    | 'mission_source'
    | 'description_source'
    | 'website_source'
    | 'donate_url_source'
    | 'vector_source'
    | 'filings_checked_at'
    | 'filing_removed'
  >
>;

export type ImportReviewInsert = TablesInsert<'import_review'>;
export type ImportLogInsert = TablesInsert<'import_logs'>;
export type SettingInsert = TablesInsert<'settings'>;

/** The database operations the import needs. Batching is the implementation's business. */
export interface ImportStore {
  /** The existing organizations among these EINs. EINs the store does not have are left out. */
  fetchExistingByEin(eins: readonly string[]): Promise<ExistingOrganization[]>;
  /** Which of these slugs any organization already uses. */
  fetchTakenSlugs(slugs: readonly string[]): Promise<string[]>;
  /** The import_review rows that already exist for these EINs, resolved or not. */
  fetchExistingReviews(eins: readonly string[]): Promise<ExistingReview[]>;
  /** The claimed organizations among these EINs with the claimant's email (SPEC 12). */
  fetchMemberContacts(eins: readonly string[]): Promise<MemberContact[]>;
  /** Insert first-time organizations. A row whose EIN already exists is left untouched. */
  insertOrganizations(rows: readonly OrganizationSeedRow[]): Promise<void>;
  /** Write the refresh columns of existing organizations, matched by EIN. Nothing else changes. */
  updateRefreshFields(rows: readonly OrganizationRefreshRow[]): Promise<void>;
  insertImportReview(rows: readonly ImportReviewInsert[]): Promise<void>;
  insertImportLog(row: ImportLogInsert): Promise<void>;
  /** Insert or replace settings rows by key. */
  upsertSettings(rows: readonly SettingInsert[]): Promise<void>;
  /** Every organization with source 'irs_bmf', with its current irs_status. */
  listIrsOrganizations(): Promise<IrsListedOrganization[]>;
  /** Set irs_status 'unknown' on these EINs (SPEC 7.4). Nothing is deleted. */
  markUnknown(eins: readonly string[]): Promise<void>;
}

export interface RunImportOptions {
  mode: ImportMode;
  /** Touch nothing in the store; write data/fixtures instead. */
  dryRun: boolean;
  /** Download the file even when the cached copy is recent. */
  fresh: boolean;
  /** Where eo_ca.csv is cached. */
  cacheDir: string;
  /** Where a dry run writes its three fixture files. */
  fixturesDir: string;
  store: ImportStore;
  log: (line: string) => void;
  /** The run time: created_at and updated_at in fixtures, started_at in import_logs. */
  now: Date;
  /** Injected by tests so a run can never reach the network. */
  fetchImpl?: typeof fetch;
  /**
   * Tell the member that their claimed profile is hidden (SPEC 12). Called once per hidden
   * organization that has a member email, after the status is written. Resolves true when the
   * notice went out; a throw is logged and counted as not sent. Without it, nobody is emailed.
   */
  notify?: (organization: HiddenOrganization) => Promise<boolean>;
}

export interface RunImportResult {
  mode: ImportMode;
  dryRun: boolean;
  asOf: AsOf;
  filePath: string;
  counts: ImportCounts;
  /** Only imported organizations with irs_status 'active' (BRAND.md: no rounded-up claims). */
  summary: ImportSummary;
  summaryText: string;
  settings: SettingInsert[];
  /** Every row the file contributed, in file order. */
  rowsRead: number;
  /** County rows imported, every status. */
  kept: number;
  /** File rows flagged for review, written to import_review or not. */
  flaggedForReview: number;
  /** Rows reviewed but not imported. */
  reviewOnly: number;
  /** Claimed organizations hidden this run, with the member contact (SPEC 12). */
  hidden: HiddenOrganization[];
  /** Paths of the files a dry run wrote; null otherwise. */
  fixtures: { organizations: string; stats: string; summary: string } | null;
}

/** Thrown, before anything is written, when the file fails the sanity guard. */
export class ImportRefusedError extends Error {
  constructor(
    message: string,
    readonly kept: number,
    readonly baseline: number,
  ) {
    super(message);
    this.name = 'ImportRefusedError';
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Split values for in.(...) filters so that no request carries more than maxItems values or more
 * than maxChars of encoded list, whichever comes first. A single value always gets a chunk.
 */
export function chunkForFilter(
  values: readonly string[],
  maxItems = BATCH_SIZE,
  maxChars = FILTER_CHAR_BUDGET,
): string[][] {
  const out: string[][] = [];
  let current: string[] = [];
  let chars = 0;
  for (const value of values) {
    const cost = encodeURIComponent(value).length + FILTER_SEPARATOR_CHARS;
    if (current.length > 0 && (current.length >= maxItems || chars + cost > maxChars)) {
      out.push(current);
      current = [];
      chars = 0;
    }
    current.push(value);
    chars += cost;
  }
  if (current.length > 0) out.push(current);
  return out;
}

/** The RFC 4122 URL namespace. */
const UUID_URL_NAMESPACE = '6ba7b811-9dad-11d1-80b4-00c04fd430c8';

/**
 * A stable id for an organization that only a dry run or an in-memory store assigns: a version 5
 * style UUID (SHA-1 of the URL namespace and vcnonprofits.com/organizations/<ein>). The database
 * assigns real ids with gen_random_uuid(); this one exists so fixtures are the same byte for byte
 * from one run to the next.
 */
export function organizationIdFromEin(ein: string): string {
  const namespace = Buffer.from(UUID_URL_NAMESPACE.replace(/-/g, ''), 'hex');
  const digest = createHash('sha1')
    .update(namespace)
    .update(`https://vcnonprofits.com/organizations/${ein}`)
    .digest();
  const bytes = Uint8Array.from(digest.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Buffer.from(bytes).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** TAX_PERIOD as the file writes it (YYYYMM), or null when blank or malformed. */
export function taxPeriodFrom(value: string | null | undefined): string | null {
  const text = nullIfEmpty(value);
  return text && /^\d{6}$/.test(text) ? text : null;
}

/**
 * The tax period to store beside revenue_amount. The BMF TAX_PERIOD is the latest return filed of
 * any kind, while REVENUE_AMT comes only from a Form 990 or 990-EZ (IRS EO BMF field definitions),
 * so the pair describes one return only when a 990 or 990-EZ filer reported a revenue amount. A
 * Form 990-N filer's zero comes from no return line and its TAX_PERIOD is the e-Postcard's, so
 * the period is left null; a blank revenue has no period either.
 */
export function revenueTaxPeriodFor(
  row: Pick<BmfRow, 'TAX_PERIOD' | 'FILING_REQ_CD'>,
  revenueAmount: number | null,
): string | null {
  if (revenueAmount === null) return null;
  if ((row.FILING_REQ_CD ?? '').trim() === FORM_990N_FILING_REQUIREMENT) return null;
  return taxPeriodFrom(row.TAX_PERIOD);
}

/** True when the ProPublica revenue already stored should survive this file's revenue. */
export function keepsProPublicaRevenue(
  existing: Pick<ExistingOrganization, 'revenue_source' | 'revenue_tax_period'>,
  fileTaxPeriod: string | null,
): boolean {
  if (existing.revenue_source !== 'propublica') return false;
  if (!existing.revenue_tax_period) return false;
  if (!fileTaxPeriod) return true;
  return existing.revenue_tax_period >= fileTaxPeriod;
}

/** The refresh payload minus the given optional columns. */
export function withoutColumns(
  full: OrganizationRefresh,
  columns: readonly OptionalRefreshColumn[],
): OrganizationRefreshUpdate {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(full)) {
    if ((columns as readonly string[]).includes(key)) continue;
    out[key] = value;
  }
  return out as OrganizationRefreshUpdate;
}

/**
 * The refresh payload for one existing organization: every refresh column, minus the revenue
 * columns when a newer ProPublica filing is stored, minus source when seed.sql set it to 'manual'
 * (a founding partner stays out of the absent-from-file check for good).
 */
export function refreshUpdateFor(
  current: Pick<ExistingOrganization, 'source' | 'revenue_source' | 'revenue_tax_period'>,
  full: OrganizationRefresh,
): OrganizationRefreshUpdate {
  const skip: OptionalRefreshColumn[] = [];
  if (keepsProPublicaRevenue(current, full.revenue_tax_period)) skip.push(...REVENUE_COLUMNS);
  if (current.source === 'manual') skip.push('source');
  return skip.length > 0 ? withoutColumns(full, skip) : full;
}

/**
 * True when this file takes a Donor Match organization out (SPEC 7.3): the stored IRS codes made it
 * eligible and the file's codes do not (a private foundation code, a grantmaking NTEE code or a
 * subsection other than 03), and the flag is still on. A founding partner keeps the eligibility
 * seed.sql gave it. The refresh never turns the flag on: a false may be a member's opt-out or an
 * admin's decision, and reinstating it is left to an admin.
 */
export function donorMatchTurnsOff(
  current: Pick<
    ExistingOrganization,
    'subsection' | 'foundation_code' | 'ntee_code' | 'donor_match_eligible' | 'founding_partner'
  >,
  next: Pick<IrsOrganization, 'subsection' | 'foundation_code' | 'ntee_code'>,
): boolean {
  if (!current.donor_match_eligible || current.founding_partner) return false;
  return isDonorMatchEligible(current) && !isDonorMatchEligible(next);
}

/** The cause areas a founding partner vector implies, by the rule causeAreasFromNtee uses. */
export function causeAreasFromVector(vector: MatchVector): CauseKey[] {
  return CAUSE_KEYS.filter((key) => (vector[`cause.${key}`] ?? 0) >= CAUSE_AREA_MIN_WEIGHT);
}

/**
 * The three slugs an organization may take, in order of preference: the base slug, the base plus
 * the last four EIN digits, and the base plus the full EIN.
 */
export function slugCandidates(base: string, ein: string): [string, string, string] {
  return [base, `${base}-${ein.slice(-4)}`, `${base}-${ein}`];
}

/** The first candidate not yet taken, recording it as taken. */
function assignSlug(base: string, ein: string, taken: Set<string>): string {
  const candidates = slugCandidates(base, ein);
  const slug = candidates.find((candidate) => !taken.has(candidate)) ?? candidates[2];
  taken.add(slug);
  return slug;
}

/** The complete first-insert row for one mapped organization: every seed row key is set. */
export function seedRowFrom(
  org: IrsOrganization,
  slug: string,
  taxPeriod: string | null,
): OrganizationSeedRow {
  return {
    ein: org.ein,
    slug,
    name: org.name,
    sort_name: org.sort_name,
    street: org.street,
    city: org.city,
    state: org.state,
    zip: org.zip,
    city_normalized: org.city_normalized,
    website: null,
    phone: null,
    mission: null,
    description: null,
    logo_path: null,
    ntee_code: org.ntee_code,
    cause_areas: org.cause_areas ?? [],
    subsection: org.subsection,
    foundation_code: org.foundation_code,
    revenue_amount: org.revenue_amount,
    revenue_band: org.revenue_band,
    revenue_source: 'irs_bmf',
    revenue_tax_period: taxPeriod,
    propublica_url: null,
    propublica_checked_at: null,
    ruling_year: org.ruling_year,
    irs_status: org.irs_status,
    claimed_by: null,
    verified: false,
    featured: false,
    featured_comped: false,
    founding_partner: false,
    donate_url: null,
    donor_match_eligible: org.donor_match_eligible,
    match_vector: org.match_vector ?? null,
    cities_served: [],
    countywide: false,
    source: org.source,
    irs_last_seen_at: org.irs_last_seen_at,
    // Admin-only columns, at their table defaults: a first insert is never hidden or merged.
    admin_hidden: false,
    merged_into: null,
  };
}

/**
 * The founding partner status from supabase/seed.sql (SPEC 6.4) on top of an IRS row: the flags,
 * the partner's reach (FOUNDING_PARTNER_REACH: countywide and cities_served), the website, the
 * vector and the cause areas it implies, source 'manual'. Rows for any other EIN come back
 * unchanged. Only a first insert goes through here; a refresh never writes these columns.
 */
export function applyFoundingPartner(row: OrganizationSeedRow): OrganizationSeedRow {
  const vector = FOUNDING_PARTNER_VECTORS[row.ein];
  if (!vector) return row;
  const reach = foundingPartnerReach(row.ein);
  return {
    ...row,
    website: FOUNDING_PARTNER_WEBSITES[row.ein] ?? row.website,
    cause_areas: causeAreasFromVector(vector),
    verified: true,
    featured: true,
    founding_partner: true,
    donor_match_eligible: true,
    match_vector: vector,
    cities_served: [...reach.cities_served],
    countywide: reach.countywide,
    source: 'manual',
    admin_hidden: false,
    merged_into: null,
  };
}

/** A full organizations Row from a seed row, for fixtures and the in-memory store. */
export function organizationRowFrom(
  row: OrganizationSeedRow,
  id: string,
  timestamp: string,
): Organization {
  return { ...row, id, search_tsv: null, created_at: timestamp, updated_at: timestamp };
}

/** A full Row from any insert, for the in-memory store. Missing columns take the table defaults. */
export function completeOrganizationRow(
  insert: OrganizationInsert,
  id: string,
  timestamp: string,
): Organization {
  return {
    id,
    ein: insert.ein,
    slug: insert.slug,
    name: insert.name,
    sort_name: insert.sort_name ?? null,
    street: insert.street ?? null,
    city: insert.city ?? null,
    state: insert.state ?? null,
    zip: insert.zip ?? null,
    city_normalized: insert.city_normalized ?? null,
    website: insert.website ?? null,
    phone: insert.phone ?? null,
    mission: insert.mission ?? null,
    description: insert.description ?? null,
    logo_path: insert.logo_path ?? null,
    ntee_code: insert.ntee_code ?? null,
    cause_areas: insert.cause_areas ?? [],
    subsection: insert.subsection ?? null,
    foundation_code: insert.foundation_code ?? null,
    revenue_amount: insert.revenue_amount ?? null,
    revenue_band: insert.revenue_band ?? null,
    revenue_source: insert.revenue_source ?? 'irs_bmf',
    revenue_tax_period: insert.revenue_tax_period ?? null,
    propublica_url: insert.propublica_url ?? null,
    propublica_checked_at: insert.propublica_checked_at ?? null,
    ruling_year: insert.ruling_year ?? null,
    irs_status: insert.irs_status ?? 'active',
    claimed_by: insert.claimed_by ?? null,
    verified: insert.verified ?? false,
    featured: insert.featured ?? false,
    featured_comped: insert.featured_comped ?? false,
    founding_partner: insert.founding_partner ?? false,
    donate_url: insert.donate_url ?? null,
    donor_match_eligible: insert.donor_match_eligible ?? true,
    match_vector: insert.match_vector ?? null,
    cities_served: insert.cities_served ?? [],
    countywide: insert.countywide ?? false,
    source: insert.source ?? 'irs_bmf',
    irs_last_seen_at: insert.irs_last_seen_at ?? null,
    admin_hidden: insert.admin_hidden ?? false,
    merged_into: insert.merged_into ?? null,
    search_tsv: null,
    created_at: insert.created_at ?? timestamp,
    updated_at: insert.updated_at ?? timestamp,
  };
}

/**
 * The settings rows for statsForSettings output. The source line travels with the number as
 * { value, source }, so a Stat can show its caption without recomputing it (CLAUDE.md: a Stat
 * without a source does not ship).
 */
export function settingsRowsFrom(rows: readonly SettingsStatRow[]): SettingInsert[] {
  return rows.map(({ key, value, source }) => ({ key, value: { value, source } }));
}

/** Counts ordered the way the printed summary lists them: largest first, then by name. */
function orderedCounts(counts: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, count] of Object.entries(counts).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  )) {
    out[key] = count;
  }
  return out;
}

/**
 * The by-city, by-cause-area and by-subsection counts as settings rows (SPEC 7.5: the same summary
 * the script prints), each { value, source } like the totals, so the About page or a sector data
 * page reads them from the database with their caption. Subsections are keyed by IRS code.
 */
export function breakdownSettingsRows(summary: ImportSummary, asOf: AsOf): SettingInsert[] {
  const source = bmfSourceLine(asOf);
  return [
    { key: BREAKDOWN_SETTING_KEYS.byCity, value: { value: orderedCounts(summary.byCity), source } },
    {
      key: BREAKDOWN_SETTING_KEYS.byCauseArea,
      value: { value: orderedCounts(summary.byCauseArea), source },
    },
    {
      key: BREAKDOWN_SETTING_KEYS.bySubsection,
      value: { value: orderedCounts(summary.bySubsection), source },
    },
  ];
}

/** Every settings row a run writes: the totals from statsForSettings, then the breakdowns. */
export function allSettingsRows(summary: ImportSummary, asOf: AsOf): SettingInsert[] {
  return [
    ...settingsRowsFrom(statsForSettings(summary, asOf)),
    ...breakdownSettingsRows(summary, asOf),
  ];
}

function reviewRowFrom(row: BmfRow, ein: string, reason: string): ImportReviewInsert {
  return {
    ein: ein || null,
    name: nullIfEmpty(row.NAME),
    city: nullIfEmpty(row.CITY),
    zip: nullIfEmpty(row.ZIP),
    reason,
    raw: row,
  };
}

/** The key an import_review row is deduplicated on: its EIN and its reason. */
function reviewKey(ein: string | null | undefined, reason: string | null | undefined): string {
  return `${ein ?? ''}\n${reason ?? ''}`;
}

interface KeptRow {
  org: IrsOrganization;
  taxPeriod: string | null;
}

/** One organization per line, so the committed fixture diffs by row. */
function organizationsJson(rows: readonly Organization[]): string {
  if (rows.length === 0) return '[]\n';
  return `[\n${rows.map((row) => `  ${JSON.stringify(row)}`).join(',\n')}\n]\n`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// ---------------------------------------------------------------------------
// The pipeline
// ---------------------------------------------------------------------------

/**
 * Run the import. A run that throws (a download failure, a refused file, a batch error) still
 * leaves an import_logs row that says so, unless the run was a dry run; the error is rethrown.
 */
export async function runImport(options: RunImportOptions): Promise<RunImportResult> {
  try {
    return await executeImport(options);
  } catch (error) {
    if (!options.dryRun) await logFailure(options, error);
    throw error;
  }
}

async function logFailure(options: RunImportOptions, error: unknown): Promise<void> {
  try {
    await options.store.insertImportLog({
      source: 'irs_bmf',
      started_at: options.now.toISOString(),
      finished_at: new Date().toISOString(),
      counts: null,
      note: `${options.mode} failed: ${errorMessage(error)}`,
    });
  } catch (logError) {
    options.log(`Could not record the failed run in import_logs: ${errorMessage(logError)}`);
  }
}

async function executeImport(options: RunImportOptions): Promise<RunImportResult> {
  const { mode, dryRun, store, log, now } = options;
  const file: BmfFileInfo = await ensureBmfFile({
    cacheDir: options.cacheDir,
    fresh: options.fresh,
    now: () => now,
    fetchImpl: options.fetchImpl,
  });
  const fileDate = file.lastModified ?? file.downloadedAt;
  log(
    `${file.downloaded ? 'Downloaded' : 'Using cached'} ${file.path} (${file.asOf.month} ${file.asOf.year})`,
  );

  const counts: ImportCounts = {
    new: 0,
    updated: 0,
    dropped: 0,
    reviewed: 0,
    skipped_subsection: 0,
    revoked: 0,
    notified: 0,
  };
  const kept: KeptRow[] = [];
  const keptEins = new Set<string>();
  const flagged: ImportReviewInsert[] = [];
  let rowsRead = 0;
  let reviewOnly = 0;

  for await (const row of parseBmfFile(file.path)) {
    rowsRead += 1;
    if (rowsRead % PROGRESS_EVERY === 0) {
      log(`Read ${formatCount(rowsRead)} rows, kept ${formatCount(kept.length)}`);
    }
    const classification = classifyRow(row);
    if (!classification.keep && !classification.review) continue;

    const org = rowToOrganization(row, classification, fileDate);
    if (classification.review && classification.reviewReason) {
      flagged.push(reviewRowFrom(row, org.ein, classification.reviewReason));
    }
    if (!classification.keep) {
      reviewOnly += 1;
      continue;
    }
    if (!org.subsection || !INCLUDE_SUBSECTIONS.has(org.subsection)) {
      counts.skipped_subsection += 1;
      continue;
    }
    if (keptEins.has(org.ein)) {
      log(`EIN ${org.ein} appears more than once in the file; keeping the first row`);
      continue;
    }
    keptEins.add(org.ein);
    org.cause_areas = causeAreasFromNtee(org.ntee_code);
    org.match_vector = seedVectorFromNtee(org.ntee_code, org.revenue_amount, row.FILING_REQ_CD);
    kept.push({ org, taxPeriod: revenueTaxPeriodFor(row, org.revenue_amount) });
  }
  log(
    `Read ${formatCount(rowsRead)} rows: ${formatCount(kept.length)} Ventura County organizations kept, ${formatCount(flagged.length)} for review (${formatCount(reviewOnly)} reviewed without import), ${formatCount(counts.skipped_subsection)} skipped by subsection`,
  );

  // The sanity guard (both modes): the organizations the last file had are the baseline. A file
  // that keeps too few of them is refused before any write. An empty store has no baseline.
  let listed: IrsListedOrganization[] = [];
  if (!dryRun) {
    listed = await store.listIrsOrganizations();
    const baseline = listed.filter((row) => row.irs_status !== 'unknown').length;
    if (baseline > 0 && kept.length < baseline * MIN_KEPT_SHARE) {
      const share = Math.round((kept.length / baseline) * 100);
      throw new ImportRefusedError(
        `Refused ${path.basename(file.path)}: it keeps ${formatCount(kept.length)} Ventura County rows against ${formatCount(baseline)} organizations from the last file (${share} percent, under the ${Math.round(MIN_KEPT_SHARE * 100)} percent floor). Nothing was written. Check the download, the file layout and the ZIP list before running again.`,
        kept.length,
        baseline,
      );
    }
  }

  // Split into first-time inserts and refreshes. A dry run never asks the store, so every row is new.
  const existing = new Map<string, ExistingOrganization>();
  if (!dryRun) {
    const found = await store.fetchExistingByEin(kept.map(({ org }) => org.ein));
    for (const row of found) existing.set(row.ein, row);
  }
  const newRows = kept.filter(({ org }) => !existing.has(org.ein));
  const refreshRows = kept.filter(({ org }) => existing.has(org.ein));

  // Slugs: stable after the first write, so only new organizations get one. Collisions are
  // resolved against every slug already in the store and against the rest of this batch.
  const taken = new Set<string>();
  if (!dryRun && newRows.length > 0) {
    const candidates = [
      ...new Set(newRows.flatMap(({ org }) => slugCandidates(org.slug, org.ein))),
    ];
    for (const slug of await store.fetchTakenSlugs(candidates)) taken.add(slug);
  }
  const inserts: OrganizationSeedRow[] = newRows.map(({ org, taxPeriod }) =>
    applyFoundingPartner(seedRowFrom(org, assignSlug(org.slug, org.ein, taken), taxPeriod)),
  );
  counts.new = inserts.length;

  const revokedEins: string[] = [];
  let leftDonorMatch = 0;
  const updates: OrganizationRefreshRow[] = refreshRows.map(({ org, taxPeriod }) => {
    const current = existing.get(org.ein) as ExistingOrganization;
    if (current.irs_status === 'active' && org.irs_status === 'revoked') revokedEins.push(org.ein);
    const turnsOff = donorMatchTurnsOff(current, org);
    if (turnsOff) leftDonorMatch += 1;
    return {
      ...refreshUpdateFor(current, {
        ...refreshFields(org),
        revenue_source: 'irs_bmf',
        revenue_tax_period: taxPeriod,
      }),
      // The stored slug, unchanged: the upsert's proposed row must satisfy slug NOT NULL.
      slug: current.slug,
      ...(turnsOff ? { donor_match_eligible: false as const } : {}),
    };
  });
  counts.updated = updates.length;
  counts.revoked = revokedEins.length;
  if (leftDonorMatch > 0) {
    log(
      `${formatCount(leftDonorMatch)} organizations left Donor Match: the file reclassified them as ineligible (SPEC 7.3)`,
    );
  }

  // Review rows: a file row flagged for review is written once per EIN and reason, so a row an
  // admin resolved last month does not come back and the table does not grow by the whole review
  // set every run (SPEC 7.2).
  let reviews = flagged;
  if (!dryRun && flagged.length > 0) {
    const eins = [...new Set(flagged.flatMap((row) => (row.ein ? [row.ein] : [])))];
    const known = new Set(
      (await store.fetchExistingReviews(eins)).map((row) => reviewKey(row.ein, row.reason)),
    );
    reviews = flagged.filter((row) => !known.has(reviewKey(row.ein, row.reason)));
  }
  counts.reviewed = reviews.length;

  // Refresh: an organization the IRS listed before and this file's county rows no longer include
  // is marked unknown, never deleted (SPEC 7.4, 12).
  let absent: IrsListedOrganization[] = [];
  if (mode === 'refresh' && !dryRun) {
    absent = listed.filter((row) => !keptEins.has(row.ein) && row.irs_status !== 'unknown');
    counts.dropped = absent.length;
  }

  // Every organization whose profile this run hides: the file says revoked, or the file no longer
  // lists an active one. Their members are told (SPEC 12).
  const hiddenReasons = new Map<string, HiddenOrganization['reason']>();
  for (const ein of revokedEins) hiddenReasons.set(ein, 'revoked');
  for (const row of absent) if (row.irs_status === 'active') hiddenReasons.set(row.ein, 'unknown');

  // The public numbers count imported organizations with an active exemption only.
  const summary = summarize(
    kept.filter(({ org }) => org.irs_status === 'active').map(({ org }) => org),
  );
  const summaryText = formatSummary(summary, file.asOf);
  const settings = allSettingsRows(summary, file.asOf);

  const hidden: HiddenOrganization[] = [];
  let fixtures: RunImportResult['fixtures'] = null;
  if (dryRun) {
    const timestamp = now.toISOString();
    const rows = inserts.map((row) =>
      organizationRowFrom(row, organizationIdFromEin(row.ein), timestamp),
    );
    const dir = options.fixturesDir;
    await mkdir(dir, { recursive: true });
    fixtures = {
      // The fixtures directory is a runtime option, so Turbopack cannot scope it statically.
      organizations: path.join(/*turbopackIgnore: true*/ dir, FIXTURE_FILE_NAMES.organizations),
      stats: path.join(/*turbopackIgnore: true*/ dir, FIXTURE_FILE_NAMES.stats),
      summary: path.join(/*turbopackIgnore: true*/ dir, FIXTURE_FILE_NAMES.summary),
    };
    await writeFile(fixtures.organizations, organizationsJson(rows), 'utf8');
    await writeFile(fixtures.stats, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
    await writeFile(
      fixtures.summary,
      [
        summaryText,
        `Rows for review: ${formatCount(flagged.length)} (${formatCount(reviewOnly)} reviewed without import)`,
        `Rows skipped by subsection: ${formatCount(counts.skipped_subsection)}`,
        `Organizations in organizations.json: ${formatCount(rows.length)} (every imported status)`,
        `Dry run on ${timestamp} from ${path.basename(file.path)}`,
      ].join('\n') + '\n',
      'utf8',
    );
    log(
      `Wrote ${rows.length} organizations, ${settings.length} stats rows and the summary to ${dir}`,
    );
  } else {
    if (inserts.length > 0) await store.insertOrganizations(inserts);
    if (updates.length > 0) await store.updateRefreshFields(updates);
    if (reviews.length > 0) await store.insertImportReview(reviews);
    if (absent.length > 0) await store.markUnknown(absent.map((row) => row.ein));

    if (hiddenReasons.size > 0) {
      for (const contact of await store.fetchMemberContacts([...hiddenReasons.keys()])) {
        const reason = hiddenReasons.get(contact.ein);
        if (reason) hidden.push({ ...contact, reason });
      }
      for (const organization of hidden) {
        if (!organization.email || !options.notify) continue;
        try {
          if (await options.notify(organization)) counts.notified += 1;
        } catch (error) {
          log(`Could not notify the member for EIN ${organization.ein}: ${errorMessage(error)}`);
        }
      }
    }

    await store.upsertSettings(settings);
    const logCounts: ImportLogCounts = { ...counts, hidden_eins: [...hiddenReasons.keys()] };
    await store.insertImportLog({
      source: 'irs_bmf',
      started_at: now.toISOString(),
      finished_at: new Date().toISOString(),
      counts: logCounts,
      note: `${mode} from ${path.basename(file.path)}, ${file.asOf.month} ${file.asOf.year}${file.lastModified ? ` (Last-Modified ${file.lastModified})` : ''}`,
    });
  }

  log(summaryText);
  log(
    `New: ${formatCount(counts.new)}, updated: ${formatCount(counts.updated)}, dropped: ${formatCount(counts.dropped)}, reviewed: ${formatCount(counts.reviewed)} new of ${formatCount(flagged.length)} flagged, skipped by subsection: ${formatCount(counts.skipped_subsection)}, newly revoked: ${formatCount(counts.revoked)}, hidden claimed profiles: ${formatCount(hidden.length)}, members notified: ${formatCount(counts.notified)}`,
  );

  return {
    mode,
    dryRun,
    asOf: file.asOf,
    filePath: file.path,
    counts,
    summary,
    summaryText,
    settings,
    rowsRead,
    kept: kept.length,
    flaggedForReview: flagged.length,
    reviewOnly,
    hidden,
    fixtures,
  };
}

// ---------------------------------------------------------------------------
// Stores
// ---------------------------------------------------------------------------

export type ImportSupabaseClient = SupabaseClient<Database>;

/**
 * The store behind the seed script and the cron route: a service role client, 500 rows per write,
 * and every in.(...) filter chunked by count and by encoded length (FILTER_CHAR_BUDGET).
 */
export class SupabaseImportStore implements ImportStore {
  constructor(
    private readonly supabase: ImportSupabaseClient,
    private readonly batchSize = BATCH_SIZE,
    private readonly filterChars = FILTER_CHAR_BUDGET,
  ) {}

  private fail(what: string, error: { message: string }): never {
    throw new Error(`${what} failed: ${error.message}`);
  }

  private filterBatches(values: readonly string[]): string[][] {
    return chunkForFilter(values, this.batchSize, this.filterChars);
  }

  async fetchExistingByEin(eins: readonly string[]): Promise<ExistingOrganization[]> {
    const out: ExistingOrganization[] = [];
    for (const batch of this.filterBatches(eins)) {
      const { data, error } = await this.supabase
        .from('organizations')
        .select(
          'id, ein, slug, source, founding_partner, irs_status, revenue_source, revenue_tax_period, subsection, foundation_code, ntee_code, donor_match_eligible',
        )
        .in('ein', batch);
      if (error) this.fail('Reading existing organizations', error);
      out.push(...(data ?? []));
    }
    return out;
  }

  async fetchTakenSlugs(slugs: readonly string[]): Promise<string[]> {
    const out: string[] = [];
    for (const batch of this.filterBatches(slugs)) {
      const { data, error } = await this.supabase
        .from('organizations')
        .select('slug')
        .in('slug', batch);
      if (error) this.fail('Reading existing slugs', error);
      out.push(...(data ?? []).map((row) => row.slug));
    }
    return out;
  }

  async fetchExistingReviews(eins: readonly string[]): Promise<ExistingReview[]> {
    const out: ExistingReview[] = [];
    for (const batch of this.filterBatches(eins)) {
      const { data, error } = await this.supabase
        .from('import_review')
        .select('ein, reason')
        .in('ein', batch);
      if (error) this.fail('Reading import_review', error);
      for (const row of data ?? []) {
        if (row.ein !== null) out.push({ ein: row.ein, reason: row.reason });
      }
    }
    return out;
  }

  async fetchMemberContacts(eins: readonly string[]): Promise<MemberContact[]> {
    const claimed: { ein: string; name: string; claimed_by: string }[] = [];
    for (const batch of this.filterBatches(eins)) {
      const { data, error } = await this.supabase
        .from('organizations')
        .select('ein, name, claimed_by')
        .in('ein', batch)
        .not('claimed_by', 'is', null);
      if (error) this.fail('Reading claimed organizations', error);
      for (const row of data ?? []) {
        if (row.claimed_by !== null) claimed.push({ ...row, claimed_by: row.claimed_by });
      }
    }
    if (claimed.length === 0) return [];

    const emails = new Map<string, string | null>();
    const ids = [...new Set(claimed.map((row) => row.claimed_by))];
    for (const batch of this.filterBatches(ids)) {
      const { data, error } = await this.supabase
        .from('profiles')
        .select('id, email')
        .in('id', batch);
      if (error) this.fail('Reading member profiles', error);
      for (const row of data ?? []) emails.set(row.id, row.email);
    }
    return claimed.map(({ ein, name, claimed_by }) => ({
      ein,
      name,
      email: emails.get(claimed_by) ?? null,
    }));
  }

  async insertOrganizations(rows: readonly OrganizationSeedRow[]): Promise<void> {
    for (const batch of chunk(rows, this.batchSize)) {
      // on conflict (ein) do nothing: a row that appeared since the existence check is left as it is.
      const { error } = await this.supabase
        .from('organizations')
        .upsert(batch, { onConflict: 'ein', ignoreDuplicates: true });
      if (error) this.fail('Inserting organizations', error);
    }
  }

  async updateRefreshFields(rows: readonly OrganizationRefreshRow[]): Promise<void> {
    // An upsert on ein with only the refresh columns in the payload becomes
    // "insert (<those columns>) ... on conflict (ein) do update set <those columns>", one round
    // trip per batch instead of one per row. Postgres checks NOT NULL on the proposed insert row
    // before it finds the conflict, so each row carries every column that is NOT NULL with no
    // default (ORGANIZATION_REQUIRED_COLUMNS): ein, name and the stored slug, which the update
    // then sets to the value it already has. Every row exists (the pipeline checked), and rows
    // are never deleted, so the insert branch does not run. PostgREST needs every object in a
    // request to carry the same keys, so rows that keep their ProPublica revenue or their manual
    // source, or that leave Donor Match, travel in batches of their own shape.
    assertRequiredColumns(rows);
    const groups = new Map<string, OrganizationRefreshRow[]>();
    for (const row of rows) {
      const shape = Object.keys(row).sort().join(',');
      const group = groups.get(shape) ?? [];
      group.push(row);
      groups.set(shape, group);
    }
    for (const group of groups.values()) {
      for (const batch of chunk(group, this.batchSize)) {
        const { error } = await this.supabase
          .from('organizations')
          .upsert(batch as OrganizationInsert[], { onConflict: 'ein' });
        if (error) this.fail('Refreshing organizations', error);
      }
    }
  }

  async insertImportReview(rows: readonly ImportReviewInsert[]): Promise<void> {
    for (const batch of chunk(rows, this.batchSize)) {
      const { error } = await this.supabase.from('import_review').insert(batch);
      if (error) this.fail('Writing import_review', error);
    }
  }

  async insertImportLog(row: ImportLogInsert): Promise<void> {
    const { error } = await this.supabase.from('import_logs').insert(row);
    if (error) this.fail('Writing import_logs', error);
  }

  async upsertSettings(rows: readonly SettingInsert[]): Promise<void> {
    for (const batch of chunk(rows, this.batchSize)) {
      const { error } = await this.supabase.from('settings').upsert(batch, { onConflict: 'key' });
      if (error) this.fail('Writing settings', error);
    }
  }

  async listIrsOrganizations(): Promise<IrsListedOrganization[]> {
    const out: IrsListedOrganization[] = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await this.supabase
        .from('organizations')
        .select('ein, irs_status')
        .eq('source', 'irs_bmf')
        .order('ein')
        .range(from, from + PAGE_SIZE - 1);
      if (error) this.fail('Listing IRS organizations', error);
      const page = data ?? [];
      out.push(...page);
      if (page.length < PAGE_SIZE) break;
    }
    return out;
  }

  async markUnknown(eins: readonly string[]): Promise<void> {
    for (const batch of this.filterBatches(eins)) {
      const { error } = await this.supabase
        .from('organizations')
        .update({ irs_status: 'unknown' })
        .in('ein', batch);
      if (error) this.fail('Marking organizations unknown', error);
    }
  }
}

/**
 * Refuse a refresh row that misses a NOT NULL column with no default, as Postgres would with
 * 23502 before it looks for the conflicting row. Both stores apply it, so the in-memory store
 * used by the tests fails where the database would.
 */
export function assertRequiredColumns(rows: readonly object[]): void {
  for (const row of rows) {
    for (const column of ORGANIZATION_REQUIRED_COLUMNS) {
      const value = (row as Record<string, unknown>)[column];
      if (value === undefined || value === null) {
        const ein = (row as { ein?: unknown }).ein;
        throw new Error(
          `Refreshing organizations failed: null value in column "${column}" of relation "organizations" violates not-null constraint (EIN ${String(ein ?? 'unknown')})`,
        );
      }
    }
  }
}

/** The same operations on in-memory maps, for tests and for a dry run's unused store slot. */
export class FakeImportStore implements ImportStore {
  /** Organizations by EIN, as full rows. */
  readonly organizations = new Map<string, Organization>();
  /** Member profiles by id: the email the SPEC 12 notice goes to. */
  readonly profiles = new Map<string, { email: string | null }>();
  readonly reviews: ImportReview[] = [];
  readonly logs: ImportLog[] = [];
  readonly settings = new Map<string, Json>();
  /** Every store method called, in order, for asserting that a dry run touches nothing. */
  readonly calls: string[] = [];

  constructor(private readonly clock: () => Date = () => new Date()) {}

  /** Put rows in the store as if seed.sql or an earlier import had written them. */
  seed(rows: readonly OrganizationInsert[]): Organization[] {
    const timestamp = this.clock().toISOString();
    return rows.map((row) => {
      const full = completeOrganizationRow(
        row,
        row.id ?? organizationIdFromEin(row.ein),
        timestamp,
      );
      this.organizations.set(full.ein, full);
      return full;
    });
  }

  get(ein: string): Organization | undefined {
    return this.organizations.get(ein);
  }

  async fetchExistingByEin(eins: readonly string[]): Promise<ExistingOrganization[]> {
    this.calls.push('fetchExistingByEin');
    const out: ExistingOrganization[] = [];
    for (const ein of eins) {
      const row = this.organizations.get(ein);
      if (!row) continue;
      out.push({
        id: row.id,
        ein: row.ein,
        slug: row.slug,
        source: row.source,
        founding_partner: row.founding_partner,
        irs_status: row.irs_status,
        revenue_source: row.revenue_source,
        revenue_tax_period: row.revenue_tax_period,
        subsection: row.subsection,
        foundation_code: row.foundation_code,
        ntee_code: row.ntee_code,
        donor_match_eligible: row.donor_match_eligible,
      });
    }
    return out;
  }

  async fetchTakenSlugs(slugs: readonly string[]): Promise<string[]> {
    this.calls.push('fetchTakenSlugs');
    const wanted = new Set(slugs);
    return [...this.organizations.values()].map((row) => row.slug).filter((s) => wanted.has(s));
  }

  async fetchExistingReviews(eins: readonly string[]): Promise<ExistingReview[]> {
    this.calls.push('fetchExistingReviews');
    const wanted = new Set(eins);
    return this.reviews
      .filter((row) => row.ein !== null && wanted.has(row.ein))
      .map((row) => ({ ein: row.ein as string, reason: row.reason }));
  }

  async fetchMemberContacts(eins: readonly string[]): Promise<MemberContact[]> {
    this.calls.push('fetchMemberContacts');
    const out: MemberContact[] = [];
    for (const ein of eins) {
      const row = this.organizations.get(ein);
      if (!row || row.claimed_by === null) continue;
      out.push({ ein, name: row.name, email: this.profiles.get(row.claimed_by)?.email ?? null });
    }
    return out;
  }

  async insertOrganizations(rows: readonly OrganizationSeedRow[]): Promise<void> {
    this.calls.push('insertOrganizations');
    const timestamp = this.clock().toISOString();
    for (const row of rows) {
      if (this.organizations.has(row.ein)) continue;
      this.organizations.set(
        row.ein,
        organizationRowFrom(row, organizationIdFromEin(row.ein), timestamp),
      );
    }
  }

  async updateRefreshFields(rows: readonly OrganizationRefreshRow[]): Promise<void> {
    this.calls.push('updateRefreshFields');
    assertRequiredColumns(rows);
    const timestamp = this.clock().toISOString();
    for (const row of rows) {
      const current = this.organizations.get(row.ein);
      if (!current) throw new Error(`Refresh of EIN ${row.ein}, which is not in the store`);
      this.organizations.set(row.ein, { ...current, ...row, updated_at: timestamp });
    }
  }

  async insertImportReview(rows: readonly ImportReviewInsert[]): Promise<void> {
    this.calls.push('insertImportReview');
    const timestamp = this.clock().toISOString();
    for (const row of rows) {
      this.reviews.push({
        id: organizationIdFromEin(`review:${this.reviews.length}`),
        ein: row.ein ?? null,
        name: row.name ?? null,
        city: row.city ?? null,
        zip: row.zip ?? null,
        reason: row.reason ?? null,
        raw: row.raw ?? null,
        resolved: row.resolved ?? false,
        created_at: timestamp,
        updated_at: timestamp,
      });
    }
  }

  async insertImportLog(row: ImportLogInsert): Promise<void> {
    this.calls.push('insertImportLog');
    const timestamp = this.clock().toISOString();
    this.logs.push({
      id: organizationIdFromEin(`log:${this.logs.length}`),
      started_at: row.started_at ?? timestamp,
      finished_at: row.finished_at ?? null,
      source: row.source ?? null,
      counts: row.counts ?? null,
      note: row.note ?? null,
      created_at: timestamp,
      updated_at: timestamp,
    });
  }

  async upsertSettings(rows: readonly SettingInsert[]): Promise<void> {
    this.calls.push('upsertSettings');
    for (const row of rows) this.settings.set(row.key, row.value);
  }

  async listIrsOrganizations(): Promise<IrsListedOrganization[]> {
    this.calls.push('listIrsOrganizations');
    return [...this.organizations.values()]
      .filter((row) => row.source === 'irs_bmf')
      .map((row) => ({ ein: row.ein, irs_status: row.irs_status }));
  }

  async markUnknown(eins: readonly string[]): Promise<void> {
    this.calls.push('markUnknown');
    const timestamp = this.clock().toISOString();
    for (const ein of eins) {
      const current = this.organizations.get(ein);
      if (current)
        this.organizations.set(ein, { ...current, irs_status: 'unknown', updated_at: timestamp });
    }
  }
}

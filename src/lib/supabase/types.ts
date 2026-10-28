// Convenience row types and the literal unions behind the check constraints in
// supabase/migrations/20261027000200_tables.sql. Import these instead of reaching into
// database.types.ts, which pnpm db:types regenerates.

import type { IrsStatus } from '@/data/irs-codes';

import type { Database, Json, Tables, TablesInsert, TablesUpdate } from './database.types';

export type { Database, Json, Tables, TablesInsert, TablesUpdate };

// The IRS import unit owns the revenue bands and the IRS status type (src/data). They are
// re-exported here, not redeclared, so there is one source of truth for each list.
export { REVENUE_BANDS, type RevenueBand } from '@/data/revenue-bands';
export type { IrsStatus } from '@/data/irs-codes';

// Row types

export type Organization = Tables<'organizations'>;
export type Profile = Tables<'profiles'>;
export type OrgClaim = Tables<'org_claims'>;
export type Membership = Tables<'memberships'>;
export type NewsItem = Tables<'news_items'>;
export type RssFeed = Tables<'rss_feeds'>;
export type QuizResult = Tables<'quiz_results'>;
export type PolicyPosition = Tables<'policy_positions'>;
export type SignOn = Tables<'sign_ons'>;
export type Setting = Tables<'settings'>;
export type ImportReview = Tables<'import_review'>;
export type ImportLog = Tables<'import_logs'>;
export type FeaturedWaitlist = Tables<'featured_waitlist'>;

export type OrganizationInsert = TablesInsert<'organizations'>;
export type OrganizationUpdate = TablesUpdate<'organizations'>;
export type NewsItemInsert = TablesInsert<'news_items'>;
export type MembershipInsert = TablesInsert<'memberships'>;
export type MembershipUpdate = TablesUpdate<'memberships'>;

// Function result types

export type SearchOrganizationsRow =
  Database['public']['Functions']['search_organizations']['Returns'][number];
export type MatchCandidate = Database['public']['Functions']['match_candidates']['Returns'][number];

// Literal unions. Each list mirrors a check constraint in the tables migration; the database is
// the source of truth and these exist so forms and zod schemas can validate before a round trip.

export const MEMBERSHIP_TIERS = ['quarterly', 'monthly', 'weekly', 'founding'] as const;
export type MembershipTier = (typeof MEMBERSHIP_TIERS)[number];

export const MEMBERSHIP_STATUSES = [
  'active',
  'past_due',
  'canceled',
  'trialing',
  'comped',
] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

export const PROFILE_ROLES = ['donor', 'member', 'admin'] as const;
export type ProfileRole = (typeof PROFILE_ROLES)[number];

export const CLAIM_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

export const CLAIM_METHODS = ['email_domain', 'document'] as const;
export type ClaimMethod = (typeof CLAIM_METHODS)[number];

/** IrsStatus from src/data/irs-codes.ts as a list, for zod enums and forms. */
export const IRS_STATUSES = [
  'active',
  'revoked',
  'unknown',
] as const satisfies readonly IrsStatus[];

export const ORGANIZATION_SOURCES = ['irs_bmf', 'manual'] as const;
export type OrganizationSource = (typeof ORGANIZATION_SOURCES)[number];

/** Where organizations.revenue_amount came from (SPEC 7.1), per the 0600 migration. */
export const ORGANIZATION_REVENUE_SOURCES = ['irs_bmf', 'propublica'] as const;
export type OrganizationRevenueSource = (typeof ORGANIZATION_REVENUE_SOURCES)[number];

export const NEWS_SOURCES = ['member', 'rss', 'coalition'] as const;
export type NewsSource = (typeof NEWS_SOURCES)[number];

export const NEWS_STATUSES = ['draft', 'published', 'hidden'] as const;
export type NewsStatus = (typeof NEWS_STATUSES)[number];

export const POLICY_STATUSES = ['draft', 'published', 'adopted', 'archived'] as const;
export type PolicyStatus = (typeof POLICY_STATUSES)[number];

/**
 * The organization columns a member may edit from the dashboard. The same list is enforced by
 * the organizations_guard_member_update trigger; everything else belongs to the IRS import, the
 * claim flow, Stripe or an admin.
 */
export const MEMBER_EDITABLE_ORGANIZATION_COLUMNS = [
  'mission',
  'description',
  'website',
  'phone',
  'donate_url',
  'logo_path',
  'cause_areas',
  'cities_served',
  'countywide',
  'match_vector',
  'donor_match_eligible',
] as const satisfies readonly (keyof Organization)[];
export type MemberEditableOrganizationColumn =
  (typeof MEMBER_EDITABLE_ORGANIZATION_COLUMNS)[number];

/**
 * The organization columns an approved claim writes (SPEC 5.10), always together and only through
 * the service role in src/lib/claims. verified_at comes from the 0700 migration and is the date
 * the profile shows beside "Verified by the organization" (SPEC 5.5).
 */
export const CLAIM_ORGANIZATION_COLUMNS = [
  'claimed_by',
  'verified',
  'verified_at',
] as const satisfies readonly (keyof Organization)[];
export type ClaimOrganizationColumn = (typeof CLAIM_ORGANIZATION_COLUMNS)[number];

/** Settings keys the seed writes (SPEC 4). stats.* keys are written by the IRS import. */
export const SETTING_KEYS = [
  'match.results_count',
  'match.featured_max_slots',
  'match.featured_min_score',
  'match.city_penalty',
  'featured.cap_per_cause',
] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

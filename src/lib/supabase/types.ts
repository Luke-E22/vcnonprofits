// Convenience row types and the literal unions behind the check constraints, guard triggers and
// unique keys in supabase/migrations. Import these instead of reaching into database.types.ts,
// which pnpm db:types regenerates.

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
/**
 * One row per organization, cause area and email address in any case: the unique index
 * featured_waitlist_org_cause_email_key on (org_id, cause_area, lower(email)) refuses a repeat
 * with UNIQUE_VIOLATION. A row with no organization or no cause area never collides.
 */
export type FeaturedWaitlist = Tables<'featured_waitlist'>;

export type OrganizationInsert = TablesInsert<'organizations'>;
export type OrganizationUpdate = TablesUpdate<'organizations'>;
export type NewsItemInsert = TablesInsert<'news_items'>;
export type MembershipInsert = TablesInsert<'memberships'>;
export type MembershipUpdate = TablesUpdate<'memberships'>;

// Function result types

export type SearchOrganizationsArgs =
  Database['public']['Functions']['search_organizations']['Args'];
export type SearchOrganizationsRow =
  Database['public']['Functions']['search_organizations']['Returns'][number];
export type MatchCandidate = Database['public']['Functions']['match_candidates']['Returns'][number];

// Unique keys the app writes against (20261028000100_integration.sql).

/** Postgres SQLSTATE for a unique violation, as PostgREST returns it in error.code. */
export const UNIQUE_VIOLATION = '23505';

/**
 * The onConflict target of the RSS import's upsert: the news_items_org_rss_guid_key constraint.
 * It is a real unique constraint, not a partial index, so PostgREST can name it.
 */
export const NEWS_RSS_CONFLICT_TARGET = 'org_id,rss_guid';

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
 * The Donor Match keys a member cannot set in organizations.match_vector (SPEC 6.4). On every member
 * write to match_vector, organizations_guard_member_update (20261028000300) sets giving.money to 1
 * and copies the size keys from the stored vector, or, when it has none, seeds them from
 * revenue_amount, as vectorFromSliders does in the dashboard.
 */
export const MEMBER_PINNED_VECTOR_KEYS = [
  'giving.money',
  'size.small',
  'size.established',
] as const;

/**
 * The only news_items columns a member changes once a story is written: status (publish, hide,
 * unhide, back to draft) and published_at. news_items_guard_member_columns (20261028000300)
 * refuses any other member change, and on insert holds a member story to one of the ten cause area
 * labels, no link out (external false, url and rss_guid null) and an excerpt drawn from its body.
 */
export const MEMBER_NEWS_UPDATE_COLUMNS = [
  'status',
  'published_at',
] as const satisfies readonly (keyof NewsItem)[];

/**
 * The write that starts a member's RSS feed over (Save and Resume on the dashboard), the only change
 * to the fetch columns rss_feeds_guard_member_write (20261028000300, last_modified added in
 * 20261028000400) lets a member make. A new address may also clear RSS_FEED_VALIDATOR_COLUMNS. A
 * member keeps one feed per organization: a second insert fails with UNIQUE_VIOLATION.
 */
export const RSS_FEED_MEMBER_RESET = {
  error_count: 0,
  last_status: null,
  last_fetched_at: null,
} as const satisfies Partial<RssFeed>;

/**
 * The conditional request validators the hourly import stores from the feed server's response
 * (ETag, and Last-Modified sent back as If-Modified-Since). Only the import writes them; a member
 * may clear them to null, and only beside a new feed address, since they belong to the old
 * address's server (rss_feeds_guard_member_write, 20261028000400). A new feed arrives without them.
 */
export const RSS_FEED_VALIDATOR_COLUMNS = [
  'etag',
  'last_modified',
] as const satisfies readonly (keyof RssFeed)[];
export type RssFeedValidatorColumn = (typeof RSS_FEED_VALIDATOR_COLUMNS)[number];

/**
 * The organization columns only an admin or the service role may change: a hide sets admin_hidden,
 * a merge sets admin_hidden and merged_into on the source. Enforced by the
 * organizations_guard_admin_columns trigger. Neither touches irs_status, and the IRS refresh never
 * writes them, so a hide or a merge outlives every monthly refresh.
 */
export const ADMIN_ONLY_ORGANIZATION_COLUMNS = [
  'admin_hidden',
  'merged_into',
] as const satisfies readonly (keyof Organization)[];
export type AdminOnlyOrganizationColumn = (typeof ADMIN_ONLY_ORGANIZATION_COLUMNS)[number];

/**
 * The News columns only an admin or the service role may change: moderated hides a story from the
 * public whatever its status (news_items_guard_moderation). A member hides and unhides through
 * status, and cannot update or delete a moderated story at all.
 */
export const ADMIN_ONLY_NEWS_COLUMNS = ['moderated'] as const satisfies readonly (keyof NewsItem)[];
export type AdminOnlyNewsColumn = (typeof ADMIN_ONLY_NEWS_COLUMNS)[number];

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

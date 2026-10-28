// The one interface every page reads through (SPEC 3, 4, 5, 6.6, 7.5, 9). Two backends implement
// it: SupabaseDataSource (src/lib/data/supabase.ts) when Supabase is configured, and
// FixtureDataSource (src/lib/data/fixtures.ts) for preview mode on a laptop with no database.
// Every method is async and returns plain serializable objects typed from src/lib/supabase/types.ts,
// so a server component can pass a result straight to a client component.

import type { Answers, OrgCandidate } from '@/lib/match/types';
import type {
  NewsItem,
  Organization,
  PolicyPosition,
  QuizResult,
  SearchOrganizationsRow,
} from '@/lib/supabase/types';

/** One page of a list, with the filtered total so pages can draw real pagination (SPEC 5.4). */
export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  perPage: number;
}

/** The Directory grid (SPEC 5.4) shows 24 per page; a page may ask for up to 48. */
export const DIRECTORY_PAGE_SIZE = 24;
export const DIRECTORY_MAX_PAGE_SIZE = 48;

/** The News feed (SPEC 5.6) shows 30 per page. */
export const NEWS_PAGE_SIZE = 30;
export const NEWS_MAX_PAGE_SIZE = 60;

/** The default and the cap for findOrganizationsByNameOrEin. */
export const ORGANIZATION_PICK_LIMIT = 10;
export const ORGANIZATION_PICK_MAX_LIMIT = 50;

/** How many ids one getOrganizationsByIds call reads. A quiz result holds eight. */
export const ORGANIZATION_IDS_LIMIT = 100;

/**
 * What an OrgCard needs: the search_organizations row without its running total, updated_at
 * included as the function returns it. /sitemap.xml dates a profile from its SitemapRecord
 * (listSitemapRecords), not from this row.
 */
export type OrgCardData = Omit<SearchOrganizationsRow, 'total_count'>;

/**
 * An organization on the Donor Match results page (SPEC 5.3): OrgCard data plus what the Why this
 * matched line needs. toOrgCandidate in shared.ts turns one into the OrgCandidate that explainMatch
 * reads, with featured_active taken from quiz_results.featured_org_ids.
 */
export type MatchResultOrganization = OrgCardData &
  Pick<
    Organization,
    | 'match_vector'
    | 'countywide'
    | 'cities_served'
    | 'founding_partner'
    | 'donor_match_eligible'
    | 'irs_status'
    | 'revenue_source'
  >;

export interface SearchOrganizationsParams {
  /** Free text, an EIN with or without the dash, or empty to list everything. */
  q?: string | null;
  /** Cause area keys from src/data/cause-areas.ts; labels are accepted and mapped to keys. */
  causes?: readonly string[] | null;
  /**
   * A city option from src/data/cities.ts CITY_OPTIONS, which covers every place
   * placesForCityOption lists for it (Thousand Oaks includes Newbury Park (Thousand Oaks) and
   * Westlake Village), or any other string, read as one city_normalized value.
   */
  city?: string | null;
  verifiedOnly?: boolean;
  /** A revenue band, or a Size filter value from src/data/revenue-bands.ts. */
  size?: string | null;
  /** 1-based. */
  page?: number;
  /** Defaults to DIRECTORY_PAGE_SIZE and is capped at DIRECTORY_MAX_PAGE_SIZE. */
  perPage?: number;
}

/** A row of the "pick your organization" list in the join and claim flows (SPEC 5.7, 5.10). */
export type OrgPick = Pick<
  Organization,
  'id' | 'slug' | 'name' | 'ein' | 'city_normalized' | 'verified'
> & {
  /** True when claimed_by is set, so the flow can say the profile already has an owner. */
  claimed: boolean;
};

/** The organization a news item belongs to, joined for the feed. Null for coalition items. */
export interface NewsOrganizationRef {
  name: string;
  slug: string;
  city_normalized: string | null;
}

export type NewsItemWithOrg = NewsItem & { organization: NewsOrganizationRef | null };

export interface ListNewsParams {
  /** A news category: a cause area label or 'Coalition'. */
  category?: string | null;
  /**
   * The posting organization's city: a CITY_OPTIONS value, which covers the places
   * placesForCityOption lists for it, or any other string, read as one city_normalized value.
   */
  city?: string | null;
  coalitionOnly?: boolean;
  /** 1-based. */
  page?: number;
  /** Defaults to NEWS_PAGE_SIZE and is capped at NEWS_MAX_PAGE_SIZE. */
  perPage?: number;
}

/** One organization on a policy position's sign-on list (SPEC 5.9). */
export interface SignedOrganization {
  name: string;
  city: string | null;
  slug: string;
}

export interface PolicyReadOptions {
  /**
   * Also return draft positions. In Supabase mode row level security still decides, so only an
   * admin sees a draft. In preview mode the fixture's draft comes back, so a page can render the
   * first position behind isPreviewMode() with a Draft marker before Luke fills its placeholders.
   */
  includeDrafts?: boolean;
}

export type PolicyPositionSummary = PolicyPosition & { signOnCount: number };

export type PolicyPositionDetail = PolicyPositionSummary & {
  signedOrganizations: SignedOrganization[];
};

/** What /api/match records after scoring (SPEC 6.6, step 6). */
export interface QuizResultInput {
  answers: Answers;
  donorVector: Record<string, number>;
  /** In display order. */
  resultOrgIds: string[];
  /** Which of the results were Featured placements. */
  featuredOrgIds: string[];
  /** Only when the donor opted in to receive results. */
  email?: string | null;
  questionBankVersion: number;
  /**
   * How many of resultOrgIds were shown as the top results; the rest are the five more. Recorded so
   * a results page splits the list as it was assembled, whatever match.results_count says later.
   */
  shownCount?: number | null;
}

/** The caption under each home page Stat. Null when the figure has no source and must not ship. */
export interface StatsSources {
  organizationsCount: string | null;
  citiesCount: string | null;
  revenueSum: string | null;
  revenueCount: string | null;
}

/**
 * A Stat an admin publishes beyond the seed's figures (SPEC 5.8), stored as one entry of the
 * stats.extra setting: [{ "label": "...", "value": "...", "source": "Source: ..., Month Year" }].
 * An entry without all three fields is dropped, so an unsourced number never ships.
 */
export interface ExtraStat {
  label: string;
  /** Already formatted for the Stat, as the admin typed it; a number is formatted as a count. */
  value: string;
  source: string;
}

/**
 * The settings.stats.* keys the seed writes (SPEC 7.5), shaped for the home page and About
 * (SPEC 5.1, 5.8). A null field means the key is absent, and the page shows fewer Stats.
 */
export interface StatsData {
  organizationsCount: number | null;
  citiesCount: number | null;
  revenueSum: number | null;
  revenueCount: number | null;
  /** "October 2026", the month and year of the IRS file. */
  asOf: string | null;
  sources: StatsSources;
  /** Stats an admin added through the stats.extra setting, for About (SPEC 5.8). */
  extra: ExtraStat[];
}

export type PublicSettings = Record<string, unknown>;

/** One record /sitemap.xml lists (SPEC 3): its slug and when it last changed. */
export type SitemapRecord = { slug: string; updated_at: string | null };

/**
 * Everything /sitemap.xml lists beyond its static routes, each list in id order. Every list is
 * read whole, past PostgREST's max rows, so the sitemap never stops at the first 1,000 rows.
 */
export type SitemapRecords = {
  /** Every public profile: active, and not hidden or merged away by an admin (admin_hidden). */
  organizations: SitemapRecord[];
  /**
   * Every published, due member or coalition story with a page of its own: not moderated, and
   * from an organization the public can see unless it is the coalition's own. RSS items only link
   * out, so they are never listed.
   */
  stories: SitemapRecord[];
  /** Published and adopted policy positions; never a draft. */
  positions: SitemapRecord[];
};

export interface DataSource {
  /** The Directory list (SPEC 5.4), mirroring search_organizations in the migrations. */
  searchOrganizations(params: SearchOrganizationsParams): Promise<Paged<OrgCardData>>;
  /**
   * One profile (SPEC 5.5). Public rows only: a revoked or unknown organization (SPEC 7.3 and 12)
   * and one an admin hid or merged away (admin_hidden) are left out, which is also what the public
   * organizations policy does in the migrations. Every organization read below follows the same
   * rule explicitly, because a member's own select policy would otherwise show them their own
   * hidden organization on a public page.
   */
  getOrganizationBySlug(slug: string): Promise<Organization | null>;
  /** By nine-digit EIN, with or without the dash. Public rows only, as above. */
  getOrganizationByEin(ein: string): Promise<Organization | null>;
  /** Name or EIN lookup for the join and claim flows. */
  findOrganizationsByNameOrEin(q: string, limit?: number): Promise<OrgPick[]>;
  /**
   * The organizations behind a saved quiz result (SPEC 5.3), in the order of the ids given.
   * Duplicates and malformed ids are dropped, at most ORGANIZATION_IDS_LIMIT are read, and an
   * organization that is no longer active is left out, as Donor Match hides it.
   */
  getOrganizationsByIds(ids: readonly string[]): Promise<MatchResultOrganization[]>;
  /** Every organization Donor Match may score (SPEC 6.6), in the shape src/lib/match expects. */
  getMatchCandidates(): Promise<OrgCandidate[]>;
  saveQuizResult(input: QuizResultInput): Promise<{ id: string }>;
  /** shown_count is null for a result saved before the column existed or without a count. */
  getQuizResult(id: string): Promise<QuizResult | null>;
  /**
   * Record the donor's opt-in address on a saved result (SPEC 5.2), after the results email went
   * out. Throws for an id that is not a UUID or names no saved result.
   */
  setQuizResultEmail(id: string, email: string): Promise<void>;
  /**
   * The News feed (SPEC 5.6): published, dated in the past, newest first. Every public News read
   * leaves out an item an admin moderated, and a member or RSS item whose organization the public
   * cannot see, so a story never goes out under the coalition's name instead.
   */
  listNews(params: ListNewsParams): Promise<Paged<NewsItemWithOrg>>;
  /** A member or coalition story (SPEC 3). External RSS items have no story page and return null. */
  getNewsBySlug(slug: string): Promise<NewsItemWithOrg | null>;
  /** The home page's latest stories (SPEC 5.1). */
  listLatestNews(limit: number): Promise<NewsItemWithOrg[]>;
  /** "News from {name}" on a profile (SPEC 5.5). */
  listNewsForOrganization(orgId: string, limit: number): Promise<NewsItemWithOrg[]>;
  /** Published and adopted positions, newest first (SPEC 5.8); drafts too with includeDrafts. */
  listPolicyPositions(options?: PolicyReadOptions): Promise<PolicyPositionSummary[]>;
  /** One position with its sign-on count and the signed organizations (SPEC 5.9). */
  getPolicyPosition(
    slug: string,
    options?: PolicyReadOptions,
  ): Promise<PolicyPositionDetail | null>;
  getSignOnCount(positionId: string): Promise<number>;
  /** The match.*, stats.* and featured.* settings through settings_get. Other keys never come back. */
  getPublicSettings(keys: readonly string[]): Promise<PublicSettings>;
  /** The home page and About Stats (SPEC 5.1, 5.8, 7.5), including any an admin published. */
  getStats(): Promise<StatsData>;
  /**
   * The records /sitemap.xml lists (SPEC 3), each as its slug and updated_at: every public
   * profile, every member or coalition story with a public page, and every published or adopted
   * policy position. Each list is read in full, a page at a time, past PostgREST's max rows. In
   * Supabase mode the reads go through a client with no session, so they send no cookies and
   * the public policies decide what comes back.
   */
  listSitemapRecords(): Promise<SitemapRecords>;
}

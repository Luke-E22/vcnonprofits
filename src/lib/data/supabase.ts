// The DataSource backed by Supabase. Public reads go through the request-scoped server client from
// src/lib/supabase/server.ts, so row level security applies to every query. The member select
// policies also show a member their own organization and stories when they are hidden from the
// public, so every public read here also says what the public policies say: active, not hidden by
// an admin (admin_hidden), and for News not moderated. The service role client is used only where
// the migrations grant nothing else: match_candidates (service_role only) and quiz_results, which
// has no public policy by design. The service role never reaches the browser: this module imports
// 'server-only'. Where the migrations define a SQL function, it is called through rpc. A read that
// needs every row (the Donor Match candidates, a position's sign-ons, the sitemap) pages by id,
// because PostgREST cuts each response at the project's max rows setting. The sitemap reads through
// a third client, the anon key with no session (createAnonClient), so it sends no cookies and the
// route can be cached.

import 'server-only';

import { createClient as createSupabaseClient, type SupabaseClient } from '@supabase/supabase-js';

import { createAdminClient, type AdminSupabaseClient } from '@/lib/supabase/admin';
import { getSupabaseEnv, isSupabaseConfigured } from '@/lib/supabase/env';
import { createClient, type ServerSupabaseClient } from '@/lib/supabase/server';
import type { Database, Organization, PolicyPosition, QuizResult } from '@/lib/supabase/types';
import type { OrgCandidate } from '@/lib/match/types';
import type { MatchCandidate as MatchCandidateRow } from '@/lib/supabase/types';

import {
  clampPickLimit,
  einDigits,
  hasPublicSource,
  hasStoryPage,
  isPublicNews,
  isUuid,
  normalizeNewsParams,
  normalizeSearchParams,
  orderByIds,
  pageRange,
  policyStatuses,
  toMatchResultOrganization,
  toNewsItemWithOrg,
  toOrgCandidate,
  toOrgCardData,
  toOrgPick,
  toOrganizationRef,
  uniqueUuids,
  visibleOrganization,
} from './shared';
import { statsFromSettings, STATS_KEYS } from './stats';
import {
  ORGANIZATION_IDS_LIMIT,
  type DataSource,
  type ListNewsParams,
  type MatchResultOrganization,
  type NewsItemWithOrg,
  type OrgCardData,
  type OrgPick,
  type Paged,
  type PolicyPositionDetail,
  type PolicyPositionSummary,
  type PolicyReadOptions,
  type PublicSettings,
  type QuizResultInput,
  type SearchOrganizationsParams,
  type SignedOrganization,
  type SitemapRecord,
  type SitemapRecords,
  type StatsData,
} from './types';

/** A client with the anon key and no session (createAnonClient). */
export type AnonSupabaseClient = SupabaseClient<Database>;

export interface SupabaseDataSourceOptions {
  /** The request-scoped client for public reads. Defaults to src/lib/supabase/server.ts. */
  getClient?: () => Promise<ServerSupabaseClient | null>;
  /** The service role client for quiz results and match candidates. Defaults to admin.ts. */
  getAdminClient?: () => AdminSupabaseClient | null;
  /**
   * The anon client with no session for reads that must send no cookies (the sitemap), or null
   * when Supabase is not configured. Defaults to createAnonClient.
   */
  getPublicClient?: () => AnonSupabaseClient | null;
  now?: () => Date;
  /** How long one read of the Donor Match candidates is reused. Defaults to MATCH_CANDIDATES_TTL_MS. */
  candidatesTtlMs?: number;
}

/**
 * How long one read of the Donor Match candidates serves later quizzes in the same server
 * instance. A full read is about 2.6 MB in four sequential requests (four pages of
 * match_candidates for the October 2026 IRS file; a database from before 20261028000400 adds two
 * more for the verified ids), and every quiz needs the same list, so it is read at most once a
 * minute per instance. A Featured change, an admin hide or a member's vector edit reaches Donor
 * Match within this time.
 */
export const MATCH_CANDIDATES_TTL_MS = 60_000;

/** The embedded organization columns the feed and the sign-on list need. */
const NEWS_SELECT = '*, organizations(name, slug, city_normalized)' as const;
/**
 * A member or RSS story keeps its organization only while the public can see it; a coalition
 * announcement has none. Used in an or filter with the embedded organization nulled by the filters
 * publicNewsFilters adds, so a story whose organization is hidden is left out of the page and its
 * count, never credited to the coalition.
 */
const PUBLIC_SOURCE_FILTER = 'source.eq.coalition,organizations.not.is.null';
const SIGN_ON_SELECT = 'id, signed_at, organizations(name, slug, city_normalized)' as const;
const ORG_PICK_SELECT = 'id, slug, name, ein, city_normalized, verified, claimed_by' as const;
/** OrgCard columns plus what the Why this matched line needs (MatchResultOrganization). */
const RESULT_ORG_SELECT =
  'id, slug, name, city_normalized, revenue_band, cause_areas, mission, verified, featured, updated_at, match_vector, countywide, cities_served, founding_partner, donor_match_eligible, irs_status, revenue_source' as const;

/** Member and coalition stories are the only ones with a page (SPEC 3, 5.6). */
const STORY_SOURCES = ['member', 'coalition'] as const;

/**
 * The sitemap's News columns: the slug and date it lists, what hasStoryPage checks, and the
 * embedded organization the public filters null out when the organization is hidden.
 */
const SITEMAP_NEWS_SELECT = 'id, slug, updated_at, source, external, organizations(slug)' as const;

/**
 * The filters every public News read adds to a news_items query that embeds organizations:
 * published, not moderated by an admin, the embedded organization kept only while it is public
 * (active and not admin_hidden), and the story kept only when it has a public source.
 */
function publicNewsFilters<
  B extends {
    eq(column: string, value: unknown): B;
    or(filters: string): B;
  },
>(builder: B): B {
  return builder
    .eq('status', 'published')
    .eq('moderated', false)
    .eq('organizations.irs_status', 'active')
    .eq('organizations.admin_hidden', false)
    .or(PUBLIC_SOURCE_FILTER);
}

function fail(context: string, error: { message: string } | null): never {
  throw new Error(`${context}: ${error?.message ?? 'unknown error'}`);
}

/**
 * Rows asked for per request by readAllById. PostgREST cuts every response, a set-returning
 * function's included, at the project's max rows setting: 1000 on a hosted Supabase project unless
 * it is changed.
 */
export const READ_ALL_PAGE_SIZE = 1000;

type PageResponse<Row> = PromiseLike<{ data: Row[] | null; error: { message: string } | null }>;

/**
 * Every row of a read that max rows would otherwise cut, a page at a time in id order. Each page
 * starts after the last id of the one before (keyset paging), so no row is skipped or read twice
 * and the result does not depend on how Postgres happens to scan the table. The read ends on an
 * empty page or on a page shorter than one before it, which can only be the last; a short first
 * page is not taken as the end, since max rows may be set below the page size.
 */
async function readAllById<Row extends { id: string }>(
  context: string,
  readPage: (afterId: string | null, limit: number) => PageResponse<Row>,
): Promise<Row[]> {
  const rows: Row[] = [];
  let afterId: string | null = null;
  let fullest = 0;
  for (;;) {
    const { data, error } = await readPage(afterId, READ_ALL_PAGE_SIZE);
    if (error) fail(context, error);
    const page = data ?? [];
    if (page.length === 0) break;
    const lastId = page[page.length - 1].id;
    // uuid text in canonical lowercase sorts as Postgres sorts uuid, so each page must end past
    // the one before. Anything else would loop or read rows twice.
    if (afterId !== null && !(lastId > afterId)) {
      fail(context, { message: 'a page did not move past the last id it was given' });
    }
    rows.push(...page);
    if (page.length < fullest) break;
    fullest = page.length;
    afterId = lastId;
  }
  return rows;
}

/**
 * A match_candidates row. Since 20261028000400_followups the function returns verified beside the
 * other columns, and since 20261110000100_filing_enrichment can_act; a database from before either
 * migration returns rows without that column.
 */
type MatchCandidateRowWithVerified = Omit<MatchCandidateRow, 'verified' | 'can_act'> & {
  verified?: boolean | null;
  can_act?: boolean | null;
};

/** True when a match_candidates row carries the verified flag (20261028000400 and later). */
function carriesVerified(row: MatchCandidateRowWithVerified): boolean {
  return typeof row.verified === 'boolean';
}

/**
 * The ids of the public verified organizations, a page at a time by id. Only a database whose
 * match_candidates predates 20261028000400 needs this read. The rows are public: the filters say
 * what the public organizations policy says.
 */
async function readVerifiedIds(supabase: ServerSupabaseClient): Promise<Set<string>> {
  const rows = await readAllById('verified organizations', (afterId, limit) => {
    const page = supabase
      .from('organizations')
      .select('id')
      .eq('verified', true)
      .eq('irs_status', 'active')
      .eq('admin_hidden', false)
      .order('id', { ascending: true })
      .limit(limit);
    return afterId ? page.gt('id', afterId) : page;
  });
  return new Set(rows.map((row) => row.id));
}

/**
 * Every organization Donor Match may score. match_candidates (service role only) leaves out hidden
 * profiles. It returns more rows than a hosted project's default max rows (3,291 for the October
 * 2026 IRS file), so it is read in pages by id and every candidate is scored, in an order that
 * does not depend on the scan. Each row carries verified, which breaks ties in the ranking, so
 * the read is match_candidates alone. A database from before 20261028000400 returns rows without
 * it; then, and only then, the verified ids are read beside it through readClient (the data source
 * passes the request client; the admin Donor Match preview may pass its service role client). Each
 * row also carries can_act, which breaks ties; toOrgCandidate reads it from the row, and a
 * database from before 20261110000100 has none, so every organization ranks by its score alone.
 */
export async function readMatchCandidates(
  admin: AdminSupabaseClient,
  readClient: () => Promise<ServerSupabaseClient>,
): Promise<OrgCandidate[]> {
  const rows = await readAllById<MatchCandidateRowWithVerified>(
    'match_candidates',
    (afterId, limit) => {
      const page = admin.rpc('match_candidates').order('id', { ascending: true }).limit(limit);
      return afterId ? page.gt('id', afterId) : page;
    },
  );
  if (rows.every(carriesVerified)) {
    return rows.map((row) => toOrgCandidate(row, row.featured_active, row.verified === true));
  }
  const verifiedIds = await readVerifiedIds(await readClient());
  return rows.map((row) => toOrgCandidate(row, row.featured_active, verifiedIds.has(row.id)));
}

/**
 * A client with the anon key and no session, or null when Supabase is not configured. It sends no
 * cookies, so a route that reads only through it can be cached (src/app/sitemap.ts exports
 * revalidate), and row level security shows it what the public policies show anyone. It holds no
 * secret and no session, so it is safe in any server code; it is still not the request client,
 * which carries the signed-in person.
 */
export function createAnonClient(): AnonSupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  const { url, anonKey } = getSupabaseEnv();
  return createSupabaseClient<Database>(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}

/** The embedded organization PostgREST returns: an object, a one-element array, or null. */
function hasEmbeddedRow(value: unknown): boolean {
  const row = Array.isArray(value) ? value[0] : value;
  return typeof row === 'object' && row !== null;
}

/**
 * PostgREST answers a range that starts past the last row with 416 Requested range not
 * satisfiable (PGRST103) when the count is exact. For a ?page= past the end that is an empty
 * page at a linkable URL (SPEC 5.6), not a failure.
 */
function isRangePastEnd(error: { code?: string } | null, status: number | undefined): boolean {
  return error?.code === 'PGRST103' || status === 416;
}

/** Strip the PostgREST pattern characters from a person's search text before an ilike. */
function likeText(value: string): string {
  return value
    .replace(/[%_*\\,().]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export class SupabaseDataSource implements DataSource {
  private readonly getClient: () => Promise<ServerSupabaseClient | null>;
  private readonly getAdminClient: () => AdminSupabaseClient | null;
  private readonly getPublicClient: () => AnonSupabaseClient | null;
  private readonly now: () => Date;
  private readonly candidatesTtlMs: number;
  /** The last candidate read and when it started; shared by every request in this instance. */
  private candidates: { startedAt: number; read: Promise<OrgCandidate[]> } | null = null;

  constructor(options: SupabaseDataSourceOptions = {}) {
    this.getClient = options.getClient ?? createClient;
    this.getAdminClient = options.getAdminClient ?? createAdminClient;
    this.getPublicClient = options.getPublicClient ?? createAnonClient;
    this.now = options.now ?? (() => new Date());
    this.candidatesTtlMs = options.candidatesTtlMs ?? MATCH_CANDIDATES_TTL_MS;
  }

  private async client(): Promise<ServerSupabaseClient> {
    const supabase = await this.getClient();
    if (!supabase) {
      throw new Error('Supabase is not configured. Set the NEXT_PUBLIC_SUPABASE_* variables.');
    }
    return supabase;
  }

  private admin(): AdminSupabaseClient {
    const admin = this.getAdminClient();
    if (!admin) {
      throw new Error('The service role is not configured. Set SUPABASE_SERVICE_ROLE_KEY.');
    }
    return admin;
  }

  private publicClient(): AnonSupabaseClient {
    const supabase = this.getPublicClient();
    if (!supabase) {
      throw new Error('Supabase is not configured. Set the NEXT_PUBLIC_SUPABASE_* variables.');
    }
    return supabase;
  }

  // Organizations

  async searchOrganizations(params: SearchOrganizationsParams): Promise<Paged<OrgCardData>> {
    const p = normalizeSearchParams(params);
    const supabase = await this.client();
    // A city filter goes to the cities parameter as every place it covers, and city stays null,
    // so the function ranks and pages the whole city in one query. The function itself leaves out
    // hidden profiles (irs_status not active, or admin_hidden).
    const { data, error } = await supabase.rpc('search_organizations', {
      q: p.q,
      causes: p.causes.length > 0 ? p.causes : undefined,
      cities: p.cities ?? undefined,
      verified_only: p.verifiedOnly,
      size: p.size ?? undefined,
      page: p.page,
      per_page: p.perPage,
    });
    if (error) fail('search_organizations', error);
    const rows = data ?? [];
    return {
      items: rows.map(toOrgCardData),
      total: rows.length > 0 ? Number(rows[0].total_count) : 0,
      page: p.page,
      perPage: p.perPage,
    };
  }

  async getOrganizationBySlug(slug: string): Promise<Organization | null> {
    const wanted = slug.trim();
    if (!wanted) return null;
    const supabase = await this.client();
    const { data, error } = await supabase.rpc('organization_by_slug', { slug: wanted });
    if (error) fail('organization_by_slug', error);
    return visibleOrganization(data?.[0] ?? null);
  }

  async getOrganizationByEin(ein: string): Promise<Organization | null> {
    const digits = einDigits(ein);
    if (!digits) return null;
    const supabase = await this.client();
    const { data, error } = await supabase
      .from('organizations')
      .select('*')
      .eq('ein', digits)
      .eq('irs_status', 'active')
      .eq('admin_hidden', false)
      .maybeSingle();
    if (error) fail('organizations by ein', error);
    return visibleOrganization(data);
  }

  async findOrganizationsByNameOrEin(q: string, limit?: number): Promise<OrgPick[]> {
    const query = q.trim();
    if (query.length < 2) return [];
    const cap = clampPickLimit(limit);
    const supabase = await this.client();
    const ein = einDigits(query);
    let builder = supabase
      .from('organizations')
      .select(ORG_PICK_SELECT)
      .eq('irs_status', 'active')
      .eq('admin_hidden', false);
    if (ein) {
      builder = builder.eq('ein', ein);
    } else {
      const pattern = likeText(query);
      if (!pattern) return [];
      builder = builder.ilike('name', `%${pattern}%`);
    }
    const { data, error } = await builder
      .order('verified', { ascending: false })
      .order('name', { ascending: true })
      .limit(cap);
    if (error) fail('organizations by name', error);
    return (data ?? []).map(toOrgPick);
  }

  async getOrganizationsByIds(ids: readonly string[]): Promise<MatchResultOrganization[]> {
    const wanted = uniqueUuids(ids, ORGANIZATION_IDS_LIMIT);
    if (wanted.length === 0) return [];
    const supabase = await this.client();
    // The public policy already limits this to public rows; the filters say so in the query too.
    const { data, error } = await supabase
      .from('organizations')
      .select(RESULT_ORG_SELECT)
      .in('id', wanted)
      .eq('irs_status', 'active')
      .eq('admin_hidden', false);
    if (error) fail('organizations by id', error);
    return orderByIds(data ?? [], wanted).map(toMatchResultOrganization);
  }

  // Donor Match

  /**
   * Every organization Donor Match may score (readMatchCandidates), read once per
   * MATCH_CANDIDATES_TTL_MS and shared by the quizzes in between, concurrent ones included. The
   * list is the same for everyone: match_candidates and the verified read apply the public rules
   * themselves. A failed read is not kept, so the next quiz reads again. Callers get their own
   * copy of the array.
   */
  async getMatchCandidates(): Promise<OrgCandidate[]> {
    const at = this.now().getTime();
    const cached = this.candidates;
    if (!cached || at - cached.startedAt >= this.candidatesTtlMs || at < cached.startedAt) {
      const read = readMatchCandidates(this.admin(), () => this.client());
      const entry = { startedAt: at, read };
      this.candidates = entry;
      read.catch(() => {
        if (this.candidates === entry) this.candidates = null;
      });
      return [...(await read)];
    }
    return [...(await cached.read)];
  }

  /** Forget the cached Donor Match candidates, so the next quiz reads them again. */
  invalidateMatchCandidates(): void {
    this.candidates = null;
  }

  async saveQuizResult(input: QuizResultInput): Promise<{ id: string }> {
    const { data, error } = await this.admin()
      .from('quiz_results')
      .insert({
        answers: { ...input.answers },
        question_bank_version: input.questionBankVersion,
        donor_vector: { ...input.donorVector },
        result_org_ids: [...input.resultOrgIds],
        featured_org_ids: [...input.featuredOrgIds],
        email: input.email ?? null,
        shown_count: input.shownCount ?? null,
      })
      .select('id')
      .single();
    if (error || !data) fail('quiz_results insert', error);
    return { id: data.id };
  }

  async getQuizResult(id: string): Promise<QuizResult | null> {
    if (!isUuid(id)) return null;
    const { data, error } = await this.admin()
      .from('quiz_results')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error) fail('quiz_results by id', error);
    return data ? { ...data, shown_count: data.shown_count ?? null } : null;
  }

  async setQuizResultEmail(id: string, email: string): Promise<void> {
    if (!isUuid(id)) throw new Error('quiz_results email: the id is not a quiz result id.');
    const { data, error } = await this.admin()
      .from('quiz_results')
      .update({ email })
      .eq('id', id)
      .select('id');
    if (error) fail('quiz_results email', error);
    if (!data || data.length === 0) {
      throw new Error('quiz_results email: no quiz result has that id.');
    }
  }

  // News

  async listNews(params: ListNewsParams): Promise<Paged<NewsItemWithOrg>> {
    const p = normalizeNewsParams(params);
    const supabase = await this.client();
    const nowIso = this.now().toISOString();
    let builder = publicNewsFilters(
      supabase.from('news_items').select(NEWS_SELECT, { count: 'exact' }),
    )
      .not('published_at', 'is', null)
      .lte('published_at', nowIso);
    if (p.category) builder = builder.eq('category', p.category);
    if (p.coalitionOnly) builder = builder.eq('source', 'coalition');
    if (p.cities) {
      // Every place the city covers. Filtering on the embedded organization nulls it out on rows
      // that do not match; dropping those rows is what makes the filter apply to the stories.
      builder = builder
        .in('organizations.city_normalized', p.cities)
        .filter('organizations', 'not.is', null);
    }
    const { from, to } = pageRange(p.page, p.perPage);
    // Ties on published_at are common (an hourly RSS import dates undated items at import time),
    // and Postgres gives equal keys no fixed order, so created_at and id keep paging stable.
    const { data, error, count, status } = await builder
      .order('published_at', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, to);
    if (error) {
      // Past the end: the empty page. The total is 0 here, as it is for the Directory, whose
      // running total is 0 on a page with no rows; a pagination component handles both the same way.
      if (isRangePastEnd(error, status)) {
        return { items: [], total: 0, page: p.page, perPage: p.perPage };
      }
      fail('news_items list', error);
    }
    return {
      // The query already keeps public sources only; the check is repeated on the rows.
      items: (data ?? []).map(toNewsItemWithOrg).filter(hasPublicSource),
      total: count ?? 0,
      page: p.page,
      perPage: p.perPage,
    };
  }

  async getNewsBySlug(slug: string): Promise<NewsItemWithOrg | null> {
    const wanted = slug.trim();
    if (!wanted) return null;
    const supabase = await this.client();
    const { data, error } = await publicNewsFilters(
      supabase.from('news_items').select(NEWS_SELECT).eq('slug', wanted),
    )
      .eq('external', false)
      .in('source', [...STORY_SOURCES])
      .maybeSingle();
    if (error) fail('news_items by slug', error);
    if (!data) return null;
    const item = toNewsItemWithOrg(data);
    return isPublicNews(item, this.now()) && hasStoryPage(item) ? item : null;
  }

  async listLatestNews(limit: number): Promise<NewsItemWithOrg[]> {
    const { items } = await this.listNews({ page: 1, perPage: limit });
    return items;
  }

  async listNewsForOrganization(orgId: string, limit: number): Promise<NewsItemWithOrg[]> {
    if (!isUuid(orgId)) return [];
    const supabase = await this.client();
    const { data, error } = await publicNewsFilters(
      supabase.from('news_items').select(NEWS_SELECT).eq('org_id', orgId),
    )
      .not('published_at', 'is', null)
      .lte('published_at', this.now().toISOString())
      .order('published_at', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .limit(Math.max(0, Math.floor(limit)));
    if (error) fail('news_items for organization', error);
    return (data ?? []).map(toNewsItemWithOrg).filter(hasPublicSource);
  }

  // Policy Agenda

  async listPolicyPositions(options: PolicyReadOptions = {}): Promise<PolicyPositionSummary[]> {
    const supabase = await this.client();
    const { data, error } = await supabase
      .from('policy_positions')
      .select('*')
      .in('status', policyStatuses(options.includeDrafts))
      .order('created_at', { ascending: false });
    if (error) fail('policy_positions list', error);
    const positions: PolicyPosition[] = data ?? [];
    const counts = await this.signOnCounts(
      supabase,
      positions.map((position) => position.id),
    );
    return positions.map((position) => ({
      ...position,
      signOnCount: counts.get(position.id) ?? 0,
    }));
  }

  /**
   * The sign-on count of each position, counted by Postgres (count exact, no rows sent), so the
   * number officials read is never cut at PostgREST's max rows the way a fetched list would be.
   * One head request per position, in parallel; the public sign_ons policy shows every row, so the
   * count matches sign_on_count.
   */
  private async signOnCounts(
    supabase: ServerSupabaseClient,
    positionIds: readonly string[],
  ): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    await Promise.all(
      positionIds.map(async (positionId) => {
        counts.set(positionId, await this.signOnCountFor(supabase, positionId));
      }),
    );
    return counts;
  }

  /** One position's sign-on count from a head request with count exact. */
  private async signOnCountFor(
    supabase: ServerSupabaseClient,
    positionId: string,
  ): Promise<number> {
    const { count, error } = await supabase
      .from('sign_ons')
      .select('id', { count: 'exact', head: true })
      .eq('position_id', positionId);
    if (error) fail('sign_ons count', error);
    return count ?? 0;
  }

  async getPolicyPosition(
    slug: string,
    options: PolicyReadOptions = {},
  ): Promise<PolicyPositionDetail | null> {
    const wanted = slug.trim();
    if (!wanted) return null;
    const supabase = await this.client();
    const { data: position, error } = await supabase
      .from('policy_positions')
      .select('*')
      .eq('slug', wanted)
      .in('status', policyStatuses(options.includeDrafts))
      .maybeSingle();
    if (error) fail('policy_positions by slug', error);
    if (!position) return null;

    // Every sign-on row is public, so Postgres counts them all (signOnCountFor): an organization
    // that is not public still counts, as sign_on_count does. The list is read in pages by id, past
    // max rows, and put back in signing order. The embedded filters null out an organization the
    // public cannot see (no longer active, or hidden by an admin) without dropping its row, for a
    // member reading their own hidden organization too; it is left off the list.
    const [signOnCount, rows] = await Promise.all([
      this.signOnCountFor(supabase, position.id),
      readAllById('sign_ons for position', (afterId, limit) => {
        const page = supabase
          .from('sign_ons')
          .select(SIGN_ON_SELECT)
          .eq('position_id', position.id)
          .eq('organizations.irs_status', 'active')
          .eq('organizations.admin_hidden', false)
          .order('id', { ascending: true })
          .limit(limit);
        return afterId ? page.gt('id', afterId) : page;
      }),
    ]);
    const ordered = [...rows].sort((a, b) =>
      a.signed_at < b.signed_at
        ? -1
        : a.signed_at > b.signed_at
          ? 1
          : a.id < b.id
            ? -1
            : a.id > b.id
              ? 1
              : 0,
    );
    const signedOrganizations: SignedOrganization[] = [];
    for (const row of ordered) {
      const ref = toOrganizationRef(row.organizations);
      if (ref)
        signedOrganizations.push({ name: ref.name, city: ref.city_normalized, slug: ref.slug });
    }
    return { ...position, signOnCount, signedOrganizations };
  }

  async getSignOnCount(positionId: string): Promise<number> {
    if (!isUuid(positionId)) return 0;
    const supabase = await this.client();
    const { data, error } = await supabase.rpc('sign_on_count', { position_id: positionId });
    if (error) fail('sign_on_count', error);
    return Number(data ?? 0);
  }

  // Settings and stats

  async getPublicSettings(keys: readonly string[]): Promise<PublicSettings> {
    if (keys.length === 0) return {};
    const supabase = await this.client();
    const { data, error } = await supabase.rpc('settings_get', { keys: [...keys] });
    if (error) fail('settings_get', error);
    const settings: PublicSettings = {};
    for (const row of data ?? []) settings[row.key] = row.value;
    return settings;
  }

  async getStats(): Promise<StatsData> {
    return statsFromSettings(await this.getPublicSettings(STATS_KEYS));
  }

  // Sitemap

  /**
   * The sitemap's three lists, each read in pages by id through the anon client (no cookies), so
   * no list stops at PostgREST's max rows. Row level security for anon already limits each table
   * to its public rows; the filters say the same in the query, and the News rows are checked again
   * as listNews checks them.
   */
  async listSitemapRecords(): Promise<SitemapRecords> {
    const supabase = this.publicClient();
    const nowIso = this.now().toISOString();
    const [organizations, stories, positions] = await Promise.all([
      readAllById('organizations for the sitemap', (afterId, limit) => {
        const page = supabase
          .from('organizations')
          .select('id, slug, updated_at')
          .eq('irs_status', 'active')
          .eq('admin_hidden', false)
          .order('id', { ascending: true })
          .limit(limit);
        return afterId ? page.gt('id', afterId) : page;
      }),
      readAllById('news_items for the sitemap', (afterId, limit) => {
        const page = publicNewsFilters(supabase.from('news_items').select(SITEMAP_NEWS_SELECT))
          .eq('external', false)
          .in('source', [...STORY_SOURCES])
          .not('slug', 'is', null)
          .not('published_at', 'is', null)
          .lte('published_at', nowIso)
          .order('id', { ascending: true })
          .limit(limit);
        return afterId ? page.gt('id', afterId) : page;
      }),
      readAllById('policy_positions for the sitemap', (afterId, limit) => {
        const page = supabase
          .from('policy_positions')
          .select('id, slug, updated_at')
          .in('status', policyStatuses(false))
          .order('id', { ascending: true })
          .limit(limit);
        return afterId ? page.gt('id', afterId) : page;
      }),
    ]);
    const record = (row: { slug: string | null; updated_at: string | null }): SitemapRecord[] =>
      row.slug ? [{ slug: row.slug, updated_at: row.updated_at }] : [];
    return {
      organizations: organizations.flatMap(record),
      stories: stories
        .filter(
          (row) =>
            hasStoryPage(row) && (row.source === 'coalition' || hasEmbeddedRow(row.organizations)),
        )
        .flatMap(record),
      positions: positions.flatMap(record),
    };
  }
}

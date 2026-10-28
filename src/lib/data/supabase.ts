// The DataSource backed by Supabase. Public reads go through the request-scoped server client from
// src/lib/supabase/server.ts, so row level security applies to every query and a member sees their
// own organization while the public sees active rows. The service role client is used only where
// the migrations grant nothing else: match_candidates (service_role only) and quiz_results, which
// has no public policy by design. The service role never reaches the browser: this module imports
// 'server-only'. Where the migrations define a SQL function, it is called through rpc.

import 'server-only';

import { createAdminClient, type AdminSupabaseClient } from '@/lib/supabase/admin';
import { createClient, type ServerSupabaseClient } from '@/lib/supabase/server';
import type { Organization, PolicyPosition, QuizResult } from '@/lib/supabase/types';
import type { OrgCandidate } from '@/lib/match/types';

import {
  clampPickLimit,
  einDigits,
  hasStoryPage,
  isPublishedNews,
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
  type StatsData,
} from './types';

export interface SupabaseDataSourceOptions {
  /** The request-scoped client for public reads. Defaults to src/lib/supabase/server.ts. */
  getClient?: () => Promise<ServerSupabaseClient | null>;
  /** The service role client for quiz results and match candidates. Defaults to admin.ts. */
  getAdminClient?: () => AdminSupabaseClient | null;
  now?: () => Date;
}

/** The embedded organization columns the feed and the sign-on list need. */
const NEWS_SELECT = '*, organizations(name, slug, city_normalized)' as const;
const SIGN_ON_SELECT = 'signed_at, organizations(name, slug, city_normalized)' as const;
const ORG_PICK_SELECT = 'id, slug, name, ein, city_normalized, verified, claimed_by' as const;
/** OrgCard columns plus what the Why this matched line needs (MatchResultOrganization). */
const RESULT_ORG_SELECT =
  'id, slug, name, city_normalized, revenue_band, cause_areas, mission, verified, featured, match_vector, countywide, cities_served, founding_partner, donor_match_eligible, irs_status' as const;

/** Member and coalition stories are the only ones with a page (SPEC 3, 5.6). */
const STORY_SOURCES = ['member', 'coalition'] as const;

function fail(context: string, error: { message: string } | null): never {
  throw new Error(`${context}: ${error?.message ?? 'unknown error'}`);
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
  private readonly now: () => Date;

  constructor(options: SupabaseDataSourceOptions = {}) {
    this.getClient = options.getClient ?? createClient;
    this.getAdminClient = options.getAdminClient ?? createAdminClient;
    this.now = options.now ?? (() => new Date());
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

  // Organizations

  async searchOrganizations(params: SearchOrganizationsParams): Promise<Paged<OrgCardData>> {
    const p = normalizeSearchParams(params);
    const supabase = await this.client();
    const { data, error } = await supabase.rpc('search_organizations', {
      q: p.q,
      causes: p.causes.length > 0 ? p.causes : undefined,
      city: p.city ?? undefined,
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
    let builder = supabase.from('organizations').select(ORG_PICK_SELECT).eq('irs_status', 'active');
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
    // The public policy already limits this to active rows; the filter says so in the query too.
    const { data, error } = await supabase
      .from('organizations')
      .select(RESULT_ORG_SELECT)
      .in('id', wanted)
      .eq('irs_status', 'active');
    if (error) fail('organizations by id', error);
    return orderByIds(data ?? [], wanted).map(toMatchResultOrganization);
  }

  // Donor Match

  async getMatchCandidates(): Promise<OrgCandidate[]> {
    const { data, error } = await this.admin().rpc('match_candidates');
    if (error) fail('match_candidates', error);
    return (data ?? []).map((row) => toOrgCandidate(row, row.featured_active));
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
    return data ?? null;
  }

  // News

  async listNews(params: ListNewsParams): Promise<Paged<NewsItemWithOrg>> {
    const p = normalizeNewsParams(params);
    const supabase = await this.client();
    const nowIso = this.now().toISOString();
    let builder = supabase
      .from('news_items')
      .select(NEWS_SELECT, { count: 'exact' })
      .eq('status', 'published')
      .not('published_at', 'is', null)
      .lte('published_at', nowIso);
    if (p.category) builder = builder.eq('category', p.category);
    if (p.coalitionOnly) builder = builder.eq('source', 'coalition');
    if (p.city) {
      // Filtering on the embedded organization nulls it out on rows that do not match; dropping
      // those rows is what makes the filter apply to the stories themselves.
      builder = builder
        .eq('organizations.city_normalized', p.city)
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
      items: (data ?? []).map(toNewsItemWithOrg),
      total: count ?? 0,
      page: p.page,
      perPage: p.perPage,
    };
  }

  async getNewsBySlug(slug: string): Promise<NewsItemWithOrg | null> {
    const wanted = slug.trim();
    if (!wanted) return null;
    const supabase = await this.client();
    const { data, error } = await supabase
      .from('news_items')
      .select(NEWS_SELECT)
      .eq('slug', wanted)
      .eq('status', 'published')
      .eq('external', false)
      .in('source', [...STORY_SOURCES])
      .maybeSingle();
    if (error) fail('news_items by slug', error);
    if (!data || !isPublishedNews(data, this.now())) return null;
    const item = toNewsItemWithOrg(data);
    return hasStoryPage(item) ? item : null;
  }

  async listLatestNews(limit: number): Promise<NewsItemWithOrg[]> {
    const { items } = await this.listNews({ page: 1, perPage: limit });
    return items;
  }

  async listNewsForOrganization(orgId: string, limit: number): Promise<NewsItemWithOrg[]> {
    if (!isUuid(orgId)) return [];
    const supabase = await this.client();
    const { data, error } = await supabase
      .from('news_items')
      .select(NEWS_SELECT)
      .eq('org_id', orgId)
      .eq('status', 'published')
      .not('published_at', 'is', null)
      .lte('published_at', this.now().toISOString())
      .order('published_at', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .limit(Math.max(0, Math.floor(limit)));
    if (error) fail('news_items for organization', error);
    return (data ?? []).map(toNewsItemWithOrg);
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
   * Sign-on counts for several positions in one query instead of one sign_on_count call each.
   * The public sign_ons policy shows every row, so counting them here matches the function.
   */
  private async signOnCounts(
    supabase: ServerSupabaseClient,
    positionIds: readonly string[],
  ): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (positionIds.length === 0) return counts;
    const { data, error } = await supabase
      .from('sign_ons')
      .select('position_id')
      .in('position_id', [...positionIds]);
    if (error) fail('sign_ons counts', error);
    for (const row of data ?? []) {
      counts.set(row.position_id, (counts.get(row.position_id) ?? 0) + 1);
    }
    return counts;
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

    const signed = await supabase
      .from('sign_ons')
      .select(SIGN_ON_SELECT)
      .eq('position_id', position.id)
      .order('signed_at', { ascending: true });
    if (signed.error) fail('sign_ons for position', signed.error);

    // Every sign-on row is public, so the rows are the count. An organization RLS hides (no
    // longer active) comes back null and is left off the list; its signature still counts.
    const rows = signed.data ?? [];
    const signedOrganizations: SignedOrganization[] = [];
    for (const row of rows) {
      const ref = toOrganizationRef(row.organizations);
      if (ref)
        signedOrganizations.push({ name: ref.name, city: ref.city_normalized, slug: ref.slug });
    }
    return { ...position, signOnCount: rows.length, signedOrganizations };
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
}

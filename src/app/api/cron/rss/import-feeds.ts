// The hourly RSS import behind /api/cron/rss (SPEC 9). Reads member feeds through the service role
// client, fetches each with conditional headers, plans rows with the pure planner in src/lib/rss
// and writes them, one feed at a time. A feed's own failure is recorded on its row and counted;
// it never stops the run. Only an error reading the feed list is thrown, for the route to report.
//
// Who is fetched: feeds of organizations whose membership is in good standing (SPEC 9: when a
// membership lapses its items stay visible and new imports stop) and whose profile is public
// (irs_status active, SPEC 7.3 and 12: a revoked or unknown profile is hidden, so nothing new is
// imported for it), minus feeds paused after ten failures in a row. Oldest last_fetched_at first, never-fetched feeds before all others, at most
// FEEDS_PER_RUN a run, and no new feed is started once RUN_TIME_BUDGET_MS has passed, so a run of
// slow feeds ends inside the route's five minutes and the rest go first next hour.

import 'server-only';

import { causeLabel, isCauseKey, type NewsCategory } from '@/data/cause-areas';
import { rssFeedPaused, sendEmail, siteUrl } from '@/lib/email';
import {
  fetchFeed,
  isFeedPaused,
  parseFeed,
  planFailure,
  planImport,
  planNotModified,
  type FeedRecord,
  type FeedUpdate,
  type FetchFeedOptions,
  type NewsItemInsert,
  type ParsedFeed,
} from '@/lib/rss';
import { postingAllowed, type MembershipStanding } from '@/lib/stripe/featured';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';

/** The most feeds one invocation fetches. */
export const FEEDS_PER_RUN = 60;
/** No feed is started after this much of the run has passed; the route may take 300 seconds. */
export const RUN_TIME_BUDGET_MS = 240_000;
/** Organization ids per memberships query, so the request URL stays short. */
const MEMBERSHIP_ID_CHUNK = 100;
/** last_status values a successful run writes (planImport and planNotModified). */
const SUCCESS_STATUSES = new Set(['ok', 'not-modified']);

const FEED_SELECT =
  'id, org_id, url, last_fetched_at, last_status, etag, error_count, organizations(name, cause_areas, claimed_by, irs_status)';

export interface FeedOrganization {
  name: string;
  cause_areas: string[];
  claimed_by: string | null;
  irs_status: string | null;
}

/** An rss_feeds row with the organization it imports for. */
export type MemberFeed = FeedRecord & { id: string; organization: FeedOrganization | null };

export interface RssCronCounts {
  /** Feeds this run tried to fetch. */
  feeds: number;
  /** Feeds that returned content which parsed and was imported. */
  fetched: number;
  /** Feeds that answered 304 Not Modified. */
  notModified: number;
  /** news_items rows written. */
  inserted: number;
  /** Feeds whose fetch, parse or write failed this run. */
  failed: number;
  /** Feeds this run paused after the tenth failure in a row; each member was emailed once. */
  paused: number;
  /**
   * Feeds not fetched: paused earlier, the organization is not in good standing, or its profile is
   * hidden because its IRS status is not active.
   */
  skipped: number;
  /** Feeds left for the next run by the per-run cap or the time budget. */
  deferred: number;
}

export interface RssCronResult extends RssCronCounts {
  /** One line per feed that failed, with the feed id and the reason. */
  errors: string[];
}

export interface RssCronOptions {
  admin: AdminSupabaseClient;
  now?: () => Date;
  /** Passed to fetchFeed; tests inject fetch and the host lookup here. */
  fetchOptions?: Pick<FetchFeedOptions, 'fetch' | 'lookup' | 'timeoutMs' | 'maxBytes'>;
  send?: typeof sendEmail;
  log?: (line: string) => void;
  feedsPerRun?: number;
  timeBudgetMs?: number;
}

type Row = Record<string, unknown>;

function isRow(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** The embedded organizations value PostgREST returns: an object, a one-element array, or null. */
function toFeedOrganization(value: unknown): FeedOrganization | null {
  const candidate = Array.isArray(value) ? value[0] : value;
  if (!isRow(candidate) || typeof candidate.name !== 'string') return null;
  return {
    name: candidate.name,
    cause_areas: Array.isArray(candidate.cause_areas)
      ? candidate.cause_areas.filter((cause): cause is string => typeof cause === 'string')
      : [],
    claimed_by: text(candidate.claimed_by),
    irs_status: text(candidate.irs_status),
  };
}

export function toMemberFeed(raw: unknown): MemberFeed | null {
  if (!isRow(raw)) return null;
  const id = text(raw.id);
  const orgId = text(raw.org_id);
  const url = text(raw.url);
  if (!id || !orgId || !url) return null;
  return {
    id,
    org_id: orgId,
    url,
    last_fetched_at: text(raw.last_fetched_at),
    last_status: text(raw.last_status),
    etag: text(raw.etag),
    error_count: typeof raw.error_count === 'number' ? raw.error_count : 0,
    organization: toFeedOrganization(raw.organizations),
  };
}

function fetchedAt(feed: MemberFeed): number {
  if (!feed.last_fetched_at) return Number.NEGATIVE_INFINITY;
  const time = Date.parse(feed.last_fetched_at);
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}

/** Never-fetched feeds first, then the longest since a fetch; ties by id so the order is stable. */
export function oldestFirst(feeds: readonly MemberFeed[]): MemberFeed[] {
  return [...feeds].sort((a, b) => fetchedAt(a) - fetchedAt(b) || a.id.localeCompare(b.id));
}

/** The organization's first cause area as a News category, or null when it lists none. */
export function primaryCategory(causeAreas: readonly string[]): NewsCategory | null {
  const key = causeAreas.find((cause) => isCauseKey(cause));
  return key ? (causeLabel(key) as NewsCategory) : null;
}

/** If-Modified-Since wants an HTTP date; the stored value is an ISO timestamp. */
export function httpDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.toUTCString();
}

/**
 * The If-Modified-Since value for a feed: the time of its last successful fetch, as an HTTP date.
 * planFailure also writes last_fetched_at, so after a failed run that column holds the failure
 * time, and asking "modified since the failure" could get a 304 for items published between the
 * last import and the failure. After a failure the header is left out and the full feed is read;
 * dedupe keeps the items already stored from coming in twice. If-None-Match is unaffected, since
 * a failure keeps the ETag of the last successful fetch.
 */
export function ifModifiedSince(
  feed: Pick<FeedRecord, 'last_fetched_at' | 'last_status'>,
): string | null {
  if (!SUCCESS_STATUSES.has(feed.last_status ?? '')) return null;
  return httpDate(feed.last_fetched_at);
}

/** True when the organization's profile is public, the only case a feed is imported for. */
export function hasPublicProfile(feed: Pick<MemberFeed, 'organization'>): boolean {
  return feed.organization?.irs_status === 'active';
}

/**
 * A feed's first import, when items older than 90 days are skipped (SPEC 9): it has never been
 * fetched, its last run did not succeed (a feed saved again from the dashboard has its status
 * cleared), or nothing has been imported for the organization yet.
 */
export function isFirstImport(feed: MemberFeed, existingKeys: ReadonlySet<string>): boolean {
  return (
    feed.last_fetched_at === null ||
    !SUCCESS_STATUSES.has(feed.last_status ?? '') ||
    existingKeys.size === 0
  );
}

/** A row for news_items: the planned insert, with no category when the organization lists none. */
export type ImportRow = Omit<NewsItemInsert, 'category'> & { category: NewsCategory | null };

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (isRow(error) && typeof error.message === 'string') return error.message;
  return String(error);
}

function errorCode(error: unknown): string | null {
  return isRow(error) && typeof error.code === 'string' ? error.code : null;
}

/** Postgres: a unique violation. */
const UNIQUE_VIOLATION = '23505';

class RssStore {
  constructor(private readonly admin: AdminSupabaseClient) {}

  async listFeeds(): Promise<MemberFeed[]> {
    const { data, error } = await this.admin
      .from('rss_feeds')
      .select(FEED_SELECT)
      .order('last_fetched_at', { ascending: true, nullsFirst: true });
    if (error) throw new Error(`Could not read rss_feeds: ${error.message}`);
    return ((data ?? []) as unknown[])
      .map(toMemberFeed)
      .filter((feed): feed is MemberFeed => feed !== null);
  }

  /** Whether each organization may post right now (the membership_in_good_standing rule). */
  async standing(orgIds: readonly string[], now: Date): Promise<Map<string, boolean>> {
    const standing = new Map<string, boolean>(orgIds.map((id) => [id, false]));
    for (let start = 0; start < orgIds.length; start += MEMBERSHIP_ID_CHUNK) {
      const chunk = orgIds.slice(start, start + MEMBERSHIP_ID_CHUNK);
      const { data, error } = await this.admin
        .from('memberships')
        .select('org_id, status, featured_addon, status_changed_at')
        .in('org_id', chunk);
      if (error) throw new Error(`Could not read memberships: ${error.message}`);
      for (const row of (data ?? []) as Array<MembershipStanding & { org_id: string }>) {
        if (postingAllowed(row, now)) standing.set(row.org_id, true);
      }
    }
    return standing;
  }

  async existingKeys(orgId: string): Promise<Set<string>> {
    const { data, error } = await this.admin
      .from('news_items')
      .select('rss_guid')
      .eq('org_id', orgId)
      .not('rss_guid', 'is', null);
    if (error) throw new Error(`Could not read imported items: ${error.message}`);
    return new Set(
      ((data ?? []) as Array<{ rss_guid: string | null }>)
        .map((row) => row.rss_guid)
        .filter((key): key is string => typeof key === 'string'),
    );
  }

  /**
   * Insert imported rows, ignoring any the database already holds. The rows were already checked
   * against the stored rss_guid values, so one multi-row insert normally goes through. If another
   * run stored one of them in between, the unique index on (org_id, rss_guid) refuses the whole
   * statement (23505); then the rows go in one at a time and a unique violation counts as already
   * imported. A plain insert rather than an upsert, because that index is partial (where rss_guid is
   * not null) and PostgREST's on_conflict cannot name a partial index: Postgres would refuse every
   * upsert with 42P10.
   */
  async insertItems(rows: readonly ImportRow[]): Promise<number> {
    if (rows.length === 0) return 0;
    const { data, error } = await this.admin
      .from('news_items')
      .insert([...rows])
      .select('id');
    if (!error) return (data ?? []).length;
    if (errorCode(error) !== UNIQUE_VIOLATION) {
      throw new Error(`Could not insert imported items: ${error.message}`);
    }
    let inserted = 0;
    for (const row of rows) {
      const single = await this.admin.from('news_items').insert(row).select('id');
      if (!single.error) {
        inserted += (single.data ?? []).length;
        continue;
      }
      if (errorCode(single.error) === UNIQUE_VIOLATION) continue;
      throw new Error(`Could not insert imported items: ${single.error.message}`);
    }
    return inserted;
  }

  async updateFeed(feedId: string, update: FeedUpdate): Promise<void> {
    const { error } = await this.admin.from('rss_feeds').update(update).eq('id', feedId);
    if (error) throw new Error(`Could not update the feed: ${error.message}`);
  }

  async email(userId: string): Promise<string | null> {
    const { data, error } = await this.admin
      .from('profiles')
      .select('email')
      .eq('id', userId)
      .maybeSingle();
    if (error) throw new Error(`Could not read the claimant's email: ${error.message}`);
    const email = (data as { email?: unknown } | null)?.email;
    return typeof email === 'string' && email.trim() ? email.trim() : null;
  }
}

/** Run one import over every eligible member feed. Throws only if the feed list cannot be read. */
export async function runRssImport(options: RssCronOptions): Promise<RssCronResult> {
  const store = new RssStore(options.admin);
  const now = options.now ?? (() => new Date());
  const send = options.send ?? sendEmail;
  const log = options.log ?? ((line: string) => console.log(`[cron/rss] ${line}`));
  const cap = options.feedsPerRun ?? FEEDS_PER_RUN;
  const budget = options.timeBudgetMs ?? RUN_TIME_BUDGET_MS;
  const startedAt = now().getTime();

  const result: RssCronResult = {
    feeds: 0,
    fetched: 0,
    notModified: 0,
    inserted: 0,
    failed: 0,
    paused: 0,
    skipped: 0,
    deferred: 0,
    errors: [],
  };

  const all = oldestFirst(await store.listFeeds());
  const candidates = all.filter((feed) => !isFeedPaused(feed) && hasPublicProfile(feed));
  const standing = await store.standing([...new Set(candidates.map((feed) => feed.org_id))], now());
  const eligible = candidates.filter((feed) => standing.get(feed.org_id) === true);
  result.skipped = all.length - eligible.length;
  const batch = eligible.slice(0, Math.max(0, cap));
  result.deferred = eligible.length - batch.length;

  async function notifyPaused(feed: MemberFeed): Promise<void> {
    const claimant = feed.organization?.claimed_by;
    if (!claimant) {
      log(`feed ${feed.id} paused; the organization has no claimant to email`);
      return;
    }
    const to = await store.email(claimant);
    if (!to) {
      log(`feed ${feed.id} paused; the claimant has no email on file`);
      return;
    }
    const sent = await send({
      to,
      ...rssFeedPaused({
        orgName: feed.organization?.name ?? 'your organization',
        feedUrl: feed.url,
        dashboardUrl: `${siteUrl()}/dashboard`,
      }),
    });
    if ('error' in sent) log(`feed ${feed.id} paused; the email failed: ${sent.error}`);
    if ('skipped' in sent) log(`feed ${feed.id} paused; the email was skipped: ${sent.reason}`);
  }

  async function recordFailure(feed: MemberFeed, message: string, at: Date): Promise<void> {
    const plan = planFailure(feed, message, at);
    await store.updateFeed(feed.id, plan.feedUpdate);
    result.failed += 1;
    result.errors.push(`${feed.id}: ${message}`);
    if (plan.justPaused) {
      result.paused += 1;
      // The row says paused before the email goes, so a later run never sends it again. A lookup
      // that fails here is logged, not counted as a second failure of the feed.
      try {
        await notifyPaused(feed);
      } catch (error) {
        log(`feed ${feed.id} paused; the email could not be sent: ${errorMessage(error)}`);
      }
    }
  }

  async function importFeed(feed: MemberFeed): Promise<void> {
    const at = now();
    const fetched = await fetchFeed(feed.url, {
      ...options.fetchOptions,
      etag: feed.etag,
      lastModified: ifModifiedSince(feed),
    });

    if (fetched.status === 'not-modified') {
      await store.updateFeed(feed.id, planNotModified(feed, at));
      result.notModified += 1;
      return;
    }
    if (fetched.status === 'error') {
      await recordFailure(feed, fetched.message, at);
      return;
    }

    let parsed: ParsedFeed;
    try {
      // The feed URL resolves relative item links, which Atom feeds often use.
      parsed = parseFeed(fetched.body, feed.url);
    } catch (error) {
      await recordFailure(feed, errorMessage(error), at);
      return;
    }

    const existingKeys = await store.existingKeys(feed.org_id);
    const category = primaryCategory(feed.organization?.cause_areas ?? []);
    const plan = planImport({
      feed,
      // planImport needs a category; an organization with no cause area gets none, below.
      primaryCategory: category ?? 'Community and civic life',
      parsed,
      existingKeys,
      now: at,
      firstImport: isFirstImport(feed, existingKeys),
      etag: fetched.etag ?? undefined,
    });
    const rows: ImportRow[] = plan.inserts.map((row) => ({ ...row, category }));
    result.inserted += await store.insertItems(rows);
    await store.updateFeed(feed.id, plan.feedUpdate);
    result.fetched += 1;
  }

  for (let index = 0; index < batch.length; index++) {
    if (now().getTime() - startedAt >= budget) {
      result.deferred += batch.length - index;
      log(`time budget reached; ${batch.length - index} feeds left for the next run`);
      break;
    }
    const feed = batch[index];
    result.feeds += 1;
    try {
      await importFeed(feed);
    } catch (error) {
      // A database write failed. The feed's error_count is left alone: this is not the feed's fault.
      result.failed += 1;
      result.errors.push(`${feed.id}: ${errorMessage(error)}`);
      log(`feed ${feed.id} failed: ${errorMessage(error)}`);
    }
  }

  return result;
}

// The hourly RSS import (SPEC 9), run by runRssJob in ./rss.ts: on Netlify from the
// rss-import-background function, and by hand through /api/cron/rss. Reads member feeds through
// the service role client, fetches each with conditional headers, plans rows with the pure planner
// in src/lib/rss and writes them, one feed at a time. A feed's own failure is recorded on its row
// and counted; it never stops the run. Only an error reading the feed list is thrown, for the job
// to report.
//
// Who is fetched: feeds of organizations whose membership is in good standing (SPEC 9: when a
// membership lapses its items stay visible and new imports stop) and whose profile is public: the
// IRS lists it as active (SPEC 7.3 and 12: a revoked or unknown profile is hidden) and no admin has
// hidden it or merged it into another (admin_hidden, SPEC 5.12), the rule the public organizations
// policy applies. Nothing new is imported for a hidden profile, since none of it could be shown.
// Feeds paused after ten failures in a row are left out too. The whole rss_feeds table is read, a
// page at a time, then ordered oldest last_fetched_at first, never-fetched feeds before all others.
// Each organization gets one feed a run, its longest waiting, however many rows it holds, so one
// member cannot take the run with many feed rows; its other feeds take their turn in later runs.
// Every feed the run takes has its turn written to last_fetched_at, also when one of our own
// database writes fails partway through its import, so a feed that keeps failing on our side moves
// back in the queue like any other and never holds its organization's place hour after hour.
// At most FEEDS_PER_RUN feeds a run, and no new feed is started once the run's time budget has
// passed (timeBudgetMs: RSS_ROUTE_TIME_BUDGET_MS by default, RSS_BACKGROUND_TIME_BUDGET_MS in the
// Netlify background function), so a run of slow feeds ends inside the limit of whatever runs it
// and the rest go first next hour.
//
// Conditional requests (SPEC 9) send back the validators the feed server gave on the last import
// that read the whole feed: its ETag as If-None-Match and its Last-Modified, exactly as written and
// kept in rss_feeds.last_modified, as If-Modified-Since. A date from this site's own clock is never
// sent, since a server compares the header with its own Last-Modified.
//
// rss_feeds.last_modified is read and written directly, with no runtime check for the column: no
// database is kept working without it. 20261028000400_followups.sql adds it, and supabase/README.md
// lists that file among the migrations to run in filename order, by hand or with the Supabase CLI.
// Nothing ties that step to a deployment, so this code can reach a database from before it. Such a
// database fails the feed list read with an error that names the column: the job answers 500
// before any feed is fetched or written, and every hourly run does the same until the migration is
// applied. That loud stop is chosen over importing quietly without If-Modified-Since, so apply
// 20261028000400 before this code is deployed.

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
/**
 * The time budget of a run inside a synchronous function, the Next route on Netlify: no feed is
 * started after 50 seconds, so the feed in flight (fetchFeed gives up after 10) and its writes
 * end near the 60 second limit.
 */
export const RSS_ROUTE_TIME_BUDGET_MS = 50_000;
/**
 * The time budget of a run inside the rss-import-background function, which Netlify stops after
 * 15 minutes: no feed is started after 14.
 */
export const RSS_BACKGROUND_TIME_BUDGET_MS = 14 * 60_000;
/** Organization ids per memberships query, so the request URL stays short. */
const MEMBERSHIP_ID_CHUNK = 100;
/** The unique constraint an imported row is checked against (news_items_org_rss_guid_key). */
export const RSS_CONFLICT_COLUMNS = 'org_id,rss_guid';
/** last_status values a successful run writes (planImport and planNotModified). */
const SUCCESS_STATUSES = new Set(['ok', 'not-modified']);
/**
 * rss_feeds rows asked for per request. PostgREST cuts every response at the project's max rows
 * setting, 1000 on a hosted Supabase project unless it is changed, so one plain read would leave
 * every feed past the thousandth out of the oldest-first order for good.
 */
export const FEED_PAGE_SIZE = 1000;

/** A Last-Modified kept and sent as a header: printable ASCII, no line breaks, of a sane length. */
const HEADER_VALUE = /^[\x20-\x7e]{1,100}$/;

const FEED_SELECT =
  'id, org_id, url, last_fetched_at, last_status, etag, last_modified, error_count, organizations(name, cause_areas, claimed_by, irs_status, admin_hidden)';

export interface FeedOrganization {
  name: string;
  cause_areas: string[];
  claimed_by: string | null;
  irs_status: string | null;
  /** True when an admin hid the organization or merged it into another. */
  admin_hidden: boolean;
}

/** An rss_feeds row with the organization it imports for. */
export type MemberFeed = FeedRecord & {
  id: string;
  organization: FeedOrganization | null;
  /**
   * The feed server's Last-Modified from the last import that read the whole feed, as the server
   * wrote it, or null when it sent none (rss_feeds.last_modified).
   */
  last_modified: string | null;
};

/**
 * The rss_feeds update a run writes: the planner's columns, plus the server's Last-Modified after
 * a run that read the whole feed. A 304 and a failure leave last_modified out and keep it.
 */
export type MemberFeedUpdate = FeedUpdate & { last_modified?: string | null };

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
   * hidden because its IRS status is not active or an admin hid or merged it.
   */
  skipped: number;
  /**
   * Feeds left for a later run because another feed of the same organization, the one waiting
   * longest, takes the organization's one place in this run.
   */
  extraFeeds: number;
  /** Feeds left for the next run by the per-run cap or the time budget. */
  deferred: number;
  /** The part of deferred left because the time budget ran out before they could start. */
  deferredByTimeBudget: number;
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
  /** No feed is started once this much of the run has passed; RSS_ROUTE_TIME_BUDGET_MS by default. */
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
    // Not null in the schema; anything but false is read as hidden, so a malformed row is skipped.
    admin_hidden: candidate.admin_hidden !== false,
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
    last_modified: text(raw.last_modified),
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

/**
 * The first feed of each organization, in the order given. Called on the oldest-first list of
 * feeds the run may fetch, it keeps each organization's longest waiting feed, so an organization
 * takes one place a run however many rss_feeds rows it holds (a member adds one, an admin merge
 * can move more onto it) and its other feeds take their turn in later runs. The turns move on
 * because every feed a run takes gets a new last_fetched_at, whatever the outcome (markTurnTaken).
 */
export function firstFeedPerOrganization(feeds: readonly MemberFeed[]): MemberFeed[] {
  const seen = new Set<string>();
  return feeds.filter((feed) => {
    if (seen.has(feed.org_id)) return false;
    seen.add(feed.org_id);
    return true;
  });
}

/** The organization's first cause area as a News category, or null when it lists none. */
export function primaryCategory(causeAreas: readonly string[]): NewsCategory | null {
  const key = causeAreas.find((cause) => isCauseKey(cause));
  return key ? (causeLabel(key) as NewsCategory) : null;
}

/**
 * The If-Modified-Since value for a feed: the Last-Modified the feed server sent with the last
 * import that read the whole feed, sent back exactly as the server wrote it (SPEC 9). Never a time
 * from this site's clock or last_fetched_at: a server compares the header with its own
 * Last-Modified, so our time could get a 304 for an item the server stamped a moment earlier on a
 * slower clock, and a server that wants an exact match would never answer 304 to it. A 304 and a
 * failed run keep the stored value, as they keep the ETag, so it is sent after a failure too: it
 * still names the last version this site read in full. Null, and no header, when nothing is stored
 * or the value could not be a header.
 */
export function ifModifiedSince(feed: Pick<MemberFeed, 'last_modified'>): string | null {
  return headerValue(feed.last_modified);
}

/**
 * The rss_feeds.last_modified a run that read the whole feed stores: the Last-Modified the server
 * sent with it, as it sent it, or null when it sent none or sent a value that could not go back as
 * a header, so an older date is never sent back. A 304 or a failure stores nothing and keeps the
 * value.
 */
export function lastModifiedToStore(lastModified: string | null | undefined): string | null {
  return headerValue(lastModified);
}

function headerValue(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed && HEADER_VALUE.test(trimmed) ? trimmed : null;
}

/**
 * True when the organization's profile is public, the only case a feed is imported for: active
 * with the IRS and not hidden or merged away by an admin (organizations_public_select).
 */
export function hasPublicProfile(feed: Pick<MemberFeed, 'organization'>): boolean {
  const organization = feed.organization;
  return (
    organization !== null && organization.irs_status === 'active' && !organization.admin_hidden
  );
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

class RssStore {
  constructor(private readonly admin: AdminSupabaseClient) {}

  /**
   * Every rss_feeds row with its organization, FEED_PAGE_SIZE rows a request in id order, so
   * PostgREST's max rows never drops a feed. Each page starts after the rows already read, counted
   * as they came back, so a project whose max rows is set below FEED_PAGE_SIZE still gets every
   * row. The read ends on a short page: empty, or shorter than the fullest page before it, which
   * can only be the last. A short first page is not taken as the end, since max rows may have cut
   * it, and a page that brings no new row ends the read rather than asking again. A feed added or
   * removed between two pages can shift the rest by one place: a row read twice is kept once, and
   * a row passed over waits for the next hour.
   */
  async listFeeds(): Promise<MemberFeed[]> {
    const feeds: MemberFeed[] = [];
    const seen = new Set<string>();
    let fullest = 0;
    for (let from = 0; ;) {
      const { data, error } = await this.admin
        .from('rss_feeds')
        .select(FEED_SELECT)
        .order('id', { ascending: true })
        .range(from, from + FEED_PAGE_SIZE - 1);
      if (error) throw new Error(`Could not read rss_feeds: ${error.message}`);
      const page = (data ?? []) as unknown[];
      let fresh = 0;
      for (const raw of page) {
        const id = isRow(raw) ? text(raw.id) : null;
        if (id !== null && seen.has(id)) continue;
        if (id !== null) seen.add(id);
        fresh += 1;
        const feed = toMemberFeed(raw);
        if (feed) feeds.push(feed);
      }
      if (page.length === 0 || page.length < fullest || fresh === 0) break;
      fullest = page.length;
      from += page.length;
    }
    return feeds;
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
   * Store imported rows in one statement, skipping any the database already holds, and return how
   * many were new. The rows were checked against the stored rss_guid values first, so a skip only
   * happens when another run stored the same item in between. news_items_org_rss_guid_key is a real
   * unique constraint on (org_id, rss_guid) since the 20261028000100 migration, so PostgREST's
   * on_conflict can name it: the statement is insert ... on conflict (org_id, rss_guid) do nothing
   * returning id, and only the rows it inserted come back.
   *
   * There is no row by row fallback. The other checks a row could fail cannot be met by an item a
   * feed sends: the parser keeps http and https links only (news_items_url_check), and an imported
   * slug ends with a hash of the organization and the dedupe key, so two rows share a slug only when
   * they share (org_id, rss_guid), which the conflict clause already skips. Any other error is a
   * real failure, reported for the feed and retried next hour with the same conditional headers.
   */
  async insertItems(rows: readonly ImportRow[]): Promise<number> {
    if (rows.length === 0) return 0;
    const { data, error } = await this.admin
      .from('news_items')
      .upsert([...rows], { onConflict: RSS_CONFLICT_COLUMNS, ignoreDuplicates: true })
      .select('id');
    if (error) throw new Error(`Could not insert imported items: ${error.message}`);
    return (data ?? []).length;
  }

  async updateFeed(feedId: string, update: MemberFeedUpdate): Promise<void> {
    const { error } = await this.admin.from('rss_feeds').update(update).eq('id', feedId);
    if (error) throw new Error(`Could not update the feed: ${error.message}`);
  }

  /**
   * Record that a feed had its turn when one of our own database writes failed partway through its
   * import: last_fetched_at only. The feed was checked at that time, so the dashboard's Last
   * checked stays true. last_status, error_count, the ETag and last_modified are left as they were,
   * since the failure is not the feed's: the member is not told the feed failed, and its next turn
   * sends the feed the same conditional request and gets the same items. A feed on its first import
   * stays on it (isFirstImport): one never fetched or saved again from the dashboard also has no
   * last_status, and no success status is written here.
   */
  async markTurnTaken(feedId: string, at: Date): Promise<void> {
    const { error } = await this.admin
      .from('rss_feeds')
      .update({ last_fetched_at: at.toISOString() })
      .eq('id', feedId);
    if (error) throw new Error(`Could not record the feed's turn: ${error.message}`);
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
  const log = options.log ?? ((line: string) => console.log(`[rss-import] ${line}`));
  const cap = options.feedsPerRun ?? FEEDS_PER_RUN;
  const budget = options.timeBudgetMs ?? RSS_ROUTE_TIME_BUDGET_MS;
  const startedAt = now().getTime();

  const result: RssCronResult = {
    feeds: 0,
    fetched: 0,
    notModified: 0,
    inserted: 0,
    failed: 0,
    paused: 0,
    skipped: 0,
    extraFeeds: 0,
    deferred: 0,
    deferredByTimeBudget: 0,
    errors: [],
  };

  const all = oldestFirst(await store.listFeeds());
  const candidates = all.filter((feed) => !isFeedPaused(feed) && hasPublicProfile(feed));
  const standing = await store.standing([...new Set(candidates.map((feed) => feed.org_id))], now());
  const eligible = candidates.filter((feed) => standing.get(feed.org_id) === true);
  result.skipped = all.length - eligible.length;
  // One feed per organization before the cap, so many rows of one member never fill the run.
  const queue = firstFeedPerOrganization(eligible);
  result.extraFeeds = eligible.length - queue.length;
  const batch = queue.slice(0, Math.max(0, cap));
  result.deferred = queue.length - batch.length;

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

  async function importFeed(feed: MemberFeed, at: Date): Promise<void> {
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
    await store.updateFeed(feed.id, {
      ...plan.feedUpdate,
      last_modified: lastModifiedToStore(fetched.lastModified),
    });
    result.fetched += 1;
  }

  for (let index = 0; index < batch.length; index++) {
    if (now().getTime() - startedAt >= budget) {
      result.deferred += batch.length - index;
      result.deferredByTimeBudget = batch.length - index;
      log(`time budget reached; ${batch.length - index} feeds left for the next run`);
      break;
    }
    const feed = batch[index];
    result.feeds += 1;
    const at = now();
    try {
      await importFeed(feed, at);
    } catch (error) {
      // A database write failed. The feed's error_count is left alone: this is not the feed's fault.
      result.failed += 1;
      result.errors.push(`${feed.id}: ${errorMessage(error)}`);
      log(`feed ${feed.id} failed: ${errorMessage(error)}`);
      // Its turn is still recorded, or a write that fails every time would keep this feed first in
      // the queue and its organization's other feeds would never run. A second failure here is
      // logged only; the feed is already counted once.
      try {
        await store.markTurnTaken(feed.id, at);
      } catch (markError) {
        log(`feed ${feed.id}: ${errorMessage(markError)}`);
      }
    }
  }

  return result;
}

// ProPublica Nonprofit Explorer enrichment (SPEC 7.1): for an EIN, the latest filing's total
// revenue, its tax period and the organization's page URL, fetched at no more than one request a
// second with a retry on 429. runEnrichment applies the result to organizations through an
// EnrichmentStore, replacing IRS revenue only with a newer filing, and never from a test: tests
// use the in-memory store and an injected fetch. [CONFIRM] SPEC 7.1: that ProPublica's terms allow
// this use.

import { revenueBand, type RevenueBand } from '@/data/revenue-bands';
import type { OrganizationRevenueSource } from '@/lib/supabase/types';
import { digitsEin } from './normalize';

export const PROPUBLICA_API_BASE = 'https://projects.propublica.org/nonprofits/api/v2';
export const PROPUBLICA_ORGANIZATION_PAGE_BASE =
  'https://projects.propublica.org/nonprofits/organizations';

/** At most one request a second. */
export const PROPUBLICA_MIN_INTERVAL_MS = 1000;
/** Retries after a 429 before giving up on an EIN for this run. */
export const PROPUBLICA_MAX_RETRIES = 3;
/** First backoff after a 429 without a Retry-After header; doubles on each retry. */
export const PROPUBLICA_BACKOFF_MS = 2000;
/** Organizations looked at within this many days are skipped. */
export const ENRICHMENT_SKIP_DAYS = 30;
/** Progress is logged every this many organizations. */
const PROGRESS_EVERY = 100;

export const DEFAULT_USER_AGENT = 'vcnonprofits.org seed script';

export function propublicaApiUrl(ein: string): string {
  return `${PROPUBLICA_API_BASE}/organizations/${ein}.json`;
}

export function propublicaOrganizationUrl(ein: string): string {
  return `${PROPUBLICA_ORGANIZATION_PAGE_BASE}/${ein}`;
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

export interface ProPublicaOrganization {
  /** Nine digits, no dash. */
  ein: string;
  name: string | null;
  /** The organization page on ProPublica, stored as propublica_url. */
  url: string;
  /** YYYYMM of the latest filing, from filings_with_data first, then filings_without_data. */
  taxPeriod: string | null;
  /** Total revenue of the latest filing with data; null when ProPublica has no filing data. */
  totalRevenue: number | null;
  /** The latest filing's PDF, when ProPublica lists one. */
  filingUrl: string | null;
  filingsWithData: number;
  filingsWithoutData: number;
}

/** A failure that is not "not listed": a bad response, a network error, or 429 past the retries. */
export class ProPublicaError extends Error {
  constructor(
    message: string,
    readonly ein: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = 'ProPublicaError';
  }
}

export interface RateLimiter {
  /** Resolves once at least the minimum interval has passed since the previous call resolved. */
  wait(): Promise<void>;
}

export interface RateLimiterOptions {
  minIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** One request per minIntervalMs across every caller that shares the limiter. */
export function createRateLimiter(options: RateLimiterOptions = {}): RateLimiter {
  const {
    minIntervalMs = PROPUBLICA_MIN_INTERVAL_MS,
    now = () => Date.now(),
    sleep = defaultSleep,
  } = options;
  let nextAllowed = 0;
  let queue: Promise<void> = Promise.resolve();
  return {
    wait() {
      queue = queue.then(async () => {
        const delay = nextAllowed - now();
        if (delay > 0) await sleep(delay);
        nextAllowed = now() + minIntervalMs;
      });
      return queue;
    },
  };
}

export interface FetchOrganizationOptions {
  fetch?: typeof fetch;
  userAgent?: string;
  limiter?: RateLimiter;
  retries?: number;
  backoffMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function objects(value: unknown): JsonObject[] {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

/** A YYYYMM tax period from tax_prd (a number or a string), or null. */
function taxPeriodOf(filing: JsonObject): string | null {
  const raw = filing.tax_prd;
  const text = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
  return /^\d{6}$/.test(text) ? text : null;
}

function numberOf(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

function stringOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** The filing with the greatest tax period, or null when none has one. */
function latestFiling(filings: JsonObject[]): JsonObject | null {
  let best: JsonObject | null = null;
  let bestPeriod = '';
  for (const filing of filings) {
    const period = taxPeriodOf(filing);
    if (period && period > bestPeriod) {
      best = filing;
      bestPeriod = period;
    }
  }
  return best;
}

/**
 * Read the organizations/<ein>.json payload. filings_with_data carry totrevenue and a tax period;
 * filings_without_data carry only the period and a PDF link, so they supply the period and the
 * link when no filing has data. A payload that is not an object is an error, not a null.
 */
export function parseOrganizationResponse(ein: string, payload: unknown): ProPublicaOrganization {
  if (!isObject(payload))
    throw new ProPublicaError('ProPublica sent a payload that is not an object', ein, null);
  const organization = isObject(payload.organization) ? payload.organization : {};
  const withData = objects(payload.filings_with_data);
  const withoutData = objects(payload.filings_without_data);

  const latestWithData = latestFiling(withData);
  const latest = latestWithData ?? latestFiling(withoutData);
  return {
    ein,
    name: stringOf(organization.name),
    url: propublicaOrganizationUrl(ein),
    taxPeriod: latest ? taxPeriodOf(latest) : null,
    totalRevenue: latestWithData ? numberOf(latestWithData.totrevenue) : null,
    filingUrl: latest ? stringOf(latest.pdf_url) : null,
    filingsWithData: withData.length,
    filingsWithoutData: withoutData.length,
  };
}

function retryDelay(response: Response, attempt: number, backoffMs: number): number {
  const header = response.headers.get('retry-after');
  const seconds = header ? Number(header) : Number.NaN;
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  return backoffMs * 2 ** attempt;
}

/**
 * The organization for an EIN, or null when ProPublica does not list it (404). Waits for the rate
 * limiter before every request and backs off on 429. Any other failure is a ProPublicaError.
 */
export async function fetchOrganization(
  ein: string,
  options: FetchOrganizationOptions = {},
): Promise<ProPublicaOrganization | null> {
  const {
    fetch: fetchImpl = fetch,
    userAgent = DEFAULT_USER_AGENT,
    limiter = createRateLimiter(),
    retries = PROPUBLICA_MAX_RETRIES,
    backoffMs = PROPUBLICA_BACKOFF_MS,
    sleep = defaultSleep,
  } = options;
  const digits = digitsEin(ein);
  if (digits.length !== 9) throw new ProPublicaError(`Not a nine-digit EIN: ${ein}`, ein, null);
  const url = propublicaApiUrl(digits);

  for (let attempt = 0; ; attempt += 1) {
    await limiter.wait();
    let response: Response;
    try {
      response = await fetchImpl(url, {
        headers: { accept: 'application/json', 'user-agent': userAgent },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new ProPublicaError(`Request to ProPublica failed: ${message}`, digits, null);
    }
    if (response.status === 404) return null;
    if (response.status === 429) {
      if (attempt >= retries) {
        throw new ProPublicaError(
          `ProPublica rate limited EIN ${digits} ${attempt + 1} times`,
          digits,
          429,
        );
      }
      await sleep(retryDelay(response, attempt, backoffMs));
      continue;
    }
    if (!response.ok) {
      throw new ProPublicaError(
        `ProPublica answered ${response.status} ${response.statusText} for EIN ${digits}`,
        digits,
        response.status,
      );
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new ProPublicaError(
        `ProPublica sent unreadable JSON for EIN ${digits}`,
        digits,
        response.status,
      );
    }
    return parseOrganizationResponse(digits, payload);
  }
}

// ---------------------------------------------------------------------------
// Enrichment
// ---------------------------------------------------------------------------

/** The organizations columns the enrichment reads. */
export interface EnrichmentCandidate {
  id: string;
  ein: string;
  name: string;
  revenue_amount: number | null;
  revenue_tax_period: string | null;
  revenue_source: string;
  propublica_checked_at: string | null;
}

/** What one look at ProPublica writes back. Every write records the look. */
export interface EnrichmentUpdate {
  propublica_checked_at: string;
  propublica_url?: string;
  revenue_amount?: number;
  revenue_band?: RevenueBand | null;
  revenue_source?: OrganizationRevenueSource;
  revenue_tax_period?: string;
}

export interface EnrichmentPlan {
  /** True when the revenue columns change. */
  replacesRevenue: boolean;
  update: EnrichmentUpdate;
  reason: string;
}

/**
 * What to write for one organization (SPEC 7.1): the ProPublica revenue replaces the stored
 * revenue only when the IRS revenue is null or ProPublica's filing is newer than the stored tax
 * period. Everything else only records the look and the page URL.
 */
export function planEnrichment(
  candidate: EnrichmentCandidate,
  result: ProPublicaOrganization | null,
  now: Date,
): EnrichmentPlan {
  const checkedAt = now.toISOString();
  if (result === null) {
    return {
      replacesRevenue: false,
      update: { propublica_checked_at: checkedAt },
      reason: 'not listed on ProPublica',
    };
  }
  const base: EnrichmentUpdate = { propublica_checked_at: checkedAt, propublica_url: result.url };
  if (result.totalRevenue === null || result.taxPeriod === null) {
    return { replacesRevenue: false, update: base, reason: 'no filing with revenue data' };
  }
  const stored = candidate.revenue_tax_period;
  const newer = stored !== null && result.taxPeriod > stored;
  if (candidate.revenue_amount !== null && !newer) {
    return {
      replacesRevenue: false,
      update: base,
      reason:
        stored === null
          ? `stored revenue has no tax period to compare with filing ${result.taxPeriod}`
          : `filing ${result.taxPeriod} is not newer than stored ${stored}`,
    };
  }
  return {
    replacesRevenue: true,
    update: {
      ...base,
      revenue_amount: result.totalRevenue,
      revenue_band: revenueBand(result.totalRevenue),
      revenue_source: 'propublica',
      revenue_tax_period: result.taxPeriod,
    },
    reason:
      candidate.revenue_amount === null
        ? `IRS revenue is null; filing ${result.taxPeriod} reports ${result.totalRevenue}`
        : `filing ${result.taxPeriod} is newer than stored ${stored}; reports ${result.totalRevenue}`,
  };
}

export interface ListCandidatesOptions {
  /** Skip organizations looked at on or after this ISO timestamp. */
  checkedBefore: string;
  /** Rows to skip in the ordered list, for resuming. */
  offset: number;
  /** Rows to return, or null for every remaining row. */
  limit: number | null;
}

/** The database operations the enrichment needs. */
export interface EnrichmentStore {
  /** Candidates newest ruling first, skipping recently checked ones; the whole list before any write. */
  listCandidates(options: ListCandidatesOptions): Promise<EnrichmentCandidate[]>;
  update(id: string, update: EnrichmentUpdate): Promise<void>;
}

export interface RunEnrichmentOptions {
  store: EnrichmentStore;
  /** Looks up one EIN; defaults to fetchOrganization with a shared limiter. */
  lookup?: (ein: string) => Promise<ProPublicaOrganization | null>;
  limit: number | null;
  offset: number;
  /** Print what would change and write nothing. */
  dryRun: boolean;
  log: (line: string) => void;
  now: Date;
  skipDays?: number;
  userAgent?: string;
  fetchImpl?: typeof fetch;
}

export interface EnrichmentChange {
  ein: string;
  name: string;
  plan: EnrichmentPlan;
}

export interface RunEnrichmentResult {
  /** Candidates the run looked at. */
  examined: number;
  /** Organizations whose revenue columns changed (or would change in a dry run). */
  replaced: number;
  /** Organizations marked checked without a revenue change. */
  checkedOnly: number;
  /** EINs ProPublica does not list. */
  notFound: number;
  /** Lookups that failed; left unchecked so the next run retries them. */
  failed: number;
  changes: EnrichmentChange[];
}

export async function runEnrichment(options: RunEnrichmentOptions): Promise<RunEnrichmentResult> {
  const { store, limit, offset, dryRun, log, now, skipDays = ENRICHMENT_SKIP_DAYS } = options;
  const lookup =
    options.lookup ??
    (() => {
      const limiter = createRateLimiter();
      return (ein: string) =>
        fetchOrganization(ein, { fetch: options.fetchImpl, userAgent: options.userAgent, limiter });
    })();
  const checkedBefore = new Date(now.getTime() - skipDays * 24 * 60 * 60 * 1000).toISOString();
  const candidates = await store.listCandidates({ checkedBefore, offset, limit });
  log(
    `${candidates.length} organizations to look up (offset ${offset}${limit === null ? '' : `, limit ${limit}`}, skipping ones checked since ${checkedBefore})${dryRun ? ', dry run' : ''}`,
  );

  const result: RunEnrichmentResult = {
    examined: 0,
    replaced: 0,
    checkedOnly: 0,
    notFound: 0,
    failed: 0,
    changes: [],
  };
  for (const candidate of candidates) {
    result.examined += 1;
    let organization: ProPublicaOrganization | null;
    try {
      organization = await lookup(candidate.ein);
    } catch (error) {
      result.failed += 1;
      const message = error instanceof Error ? error.message : String(error);
      log(`${candidate.ein} ${candidate.name}: lookup failed, ${message}`);
      continue;
    }
    const plan = planEnrichment(candidate, organization, now);
    if (organization === null) result.notFound += 1;
    if (plan.replacesRevenue) {
      result.replaced += 1;
      result.changes.push({ ein: candidate.ein, name: candidate.name, plan });
      log(
        `${candidate.ein} ${candidate.name}: ${dryRun ? 'would replace' : 'replaced'} revenue, ${plan.reason}`,
      );
    } else {
      result.checkedOnly += 1;
      if (dryRun) log(`${candidate.ein} ${candidate.name}: no change, ${plan.reason}`);
    }
    if (!dryRun) await store.update(candidate.id, plan.update);
    if (result.examined % PROGRESS_EVERY === 0) {
      log(
        `${result.examined} of ${candidates.length} looked up: ${result.replaced} replaced, ${result.notFound} not listed, ${result.failed} failed`,
      );
    }
  }
  log(
    `Done: ${result.examined} looked up, ${result.replaced} revenue ${dryRun ? 'would change' : 'replaced'}, ${result.checkedOnly} unchanged, ${result.notFound} not listed, ${result.failed} failed`,
  );
  return result;
}

/** A candidate plus the ordering column and whatever an update has written to it. */
export interface FakeEnrichmentRow extends EnrichmentCandidate {
  ruling_year: number | null;
  revenue_band?: RevenueBand | null;
  propublica_url?: string;
}

/** The same operations on an in-memory list, for tests. */
export class FakeEnrichmentStore implements EnrichmentStore {
  readonly rows: Map<string, FakeEnrichmentRow>;
  readonly updates: Array<{ id: string; update: EnrichmentUpdate }> = [];

  constructor(rows: ReadonlyArray<EnrichmentCandidate & { ruling_year: number | null }>) {
    this.rows = new Map<string, FakeEnrichmentRow>(
      rows.map((row): [string, FakeEnrichmentRow] => [row.id, { ...row }]),
    );
  }

  async listCandidates({
    checkedBefore,
    offset,
    limit,
  }: ListCandidatesOptions): Promise<EnrichmentCandidate[]> {
    const ordered = [...this.rows.values()]
      .filter(
        (row) => row.propublica_checked_at === null || row.propublica_checked_at < checkedBefore,
      )
      .sort((a, b) => (b.ruling_year ?? -1) - (a.ruling_year ?? -1) || a.ein.localeCompare(b.ein))
      .map((row) => ({
        id: row.id,
        ein: row.ein,
        name: row.name,
        revenue_amount: row.revenue_amount,
        revenue_tax_period: row.revenue_tax_period,
        revenue_source: row.revenue_source,
        propublica_checked_at: row.propublica_checked_at,
      }));
    return ordered.slice(offset, limit === null ? undefined : offset + limit);
  }

  async update(id: string, update: EnrichmentUpdate): Promise<void> {
    const row = this.rows.get(id);
    if (!row) throw new Error(`No organization with id ${id}`);
    this.rows.set(id, { ...row, ...update });
    this.updates.push({ id, update });
  }
}

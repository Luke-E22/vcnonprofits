// The IRS profile import run: for every active organization, the latest public filing's words and
// website, a check that the website is really theirs, a Donate link from it, and Donor Match data
// from the filed text. Writes go through apply_filing_enrichment, which holds the same fill rules
// under a row lock. Downloads, returns and site checks are kept on disk, so a real run after a dry
// run repeats none of that work. Tests use an in-memory store and injected fetchers; the command is
// scripts/enrich-filings.ts.

import { randomUUID } from 'node:crypto';
import { closeSync, createWriteStream, openSync, readSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { StringDecoder } from 'node:string_decoder';

import type { CauseKey } from '@/data/cause-areas';
import { errorMessage } from '@/lib/jobs/types';
import {
  classifyOrganizationText,
  isSeedVector,
  type ClassifiedText,
} from '@/lib/match/classify-text';
import { DIMENSION_KEYS, normalizeVector, SIZE_KEYS, type MatchVector } from '@/lib/match/types';
import { causeAreasFromNtee, seedVectorFromNtee } from '@/lib/match/vectors';
import type { TablesInsert } from '@/lib/supabase/types';
import { formatCount } from '../summary';
import { composeProfileText, filingSourceLabel, type ComposedProfileText } from './compose-profile';
import { EfileReader } from './efile-reader';
import { EPOSTCARD_URL, latestPostcards } from './epostcard';
import { filingIndexUrl, latestFilings, parseFilingIndex } from './filing-index';
import { parseFiledReturn } from './parse-return';
import {
  checkSite,
  normalizeWebsiteField,
  type SiteCheckResult,
  type SiteRejection,
} from './site-check';
import { createPageFetcher, type PageFetcher } from './site-fetch';
import type { FiledReturn, FilingRef, PostcardFiling } from './types';
import { httpByteSource, readZipDirectory, readZipEntry } from './zip';

export const FILING_IMPORT_SOURCE = 'irs_filings';
export const FILING_MIGRATION_FILE = 'supabase/migrations/20261110000100_filing_enrichment.sql';
export const VECTOR_SOURCE = 'filing_text';

export const FILING_CONCURRENCY = 8;
export const IRS_FILE_MAX_AGE_DAYS = 7;
export const SITE_CHECK_MAX_AGE_DAYS = 30;
/**
 * Saved with every site check. Raise it whenever a change to site-check.ts, site-fetch.ts or
 * donate-link.ts could give a different answer, so the next run asks every site again and acts on
 * no verdict the old code gave.
 */
export const SITE_CHECK_VERSION = 1;
export const SITE_CHECKS_FILE_NAME = 'site-checks.json';
export const RETURNS_DIR_NAME = 'returns';
export const POSTCARD_FILE_NAME = 'data-download-epostcard.txt';

const INDEX_YEARS = 3;
/** Early in a year the IRS has not posted that year's index, so a few more years are worth asking. */
const INDEX_YEARS_TRIED = 5;
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;
const LINE_CHUNK_BYTES = 16 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
const SITE_CHECKS_SAVE_EVERY = 100;
/** Progress is logged every this many organizations. */
const PROGRESS_EVERY = 100;
/** A Form 990-N further behind the newest filing than this no longer speaks for the website. */
const POSTCARD_WEBSITE_MAX_YEARS_BEHIND = 3;

// ---------------------------------------------------------------------------
// The data the run reads and writes
// ---------------------------------------------------------------------------

/** The organizations columns the run reads. A source column reads as null before the migration. */
export interface FilingCandidate {
  id: string;
  ein: string;
  name: string;
  ntee_code: string | null;
  revenue_amount: number | null;
  claimed_by: string | null;
  founding_partner: boolean;
  mission: string | null;
  mission_source: string | null;
  description: string | null;
  description_source: string | null;
  website: string | null;
  website_source: string | null;
  donate_url: string | null;
  donate_url_source: string | null;
  match_vector: unknown;
  cause_areas: string[];
  vector_source: string | null;
  /** The fields a person blanked, which stay blank. Empty before the migration. */
  filing_removed: string[];
}

/** What apply_filing_enrichment receives. A type alias so it is also a Json object. */
export type FilingPatch = {
  filings_checked_at: string;
  mission?: string;
  mission_source?: string;
  description?: string;
  description_source?: string;
  website?: string;
  website_source?: string;
  donate_url?: string;
  /** The page the link was found on. */
  donate_url_source?: string;
  match_vector?: MatchVector;
  cause_areas?: CauseKey[];
  vector_source?: typeof VECTOR_SOURCE;
};

type TextField = 'mission' | 'description' | 'website' | 'donate_url';
export type FilingField = TextField | 'match_vector';
/** What the import can take back. Its words are only ever replaced, but a link can go bad. */
export type ClearableField = 'website' | 'donate_url';

/** How apply_filing_enrichment names a field it took back in the list it returns. */
function clearedName(field: ClearableField): string {
  return `cleared:${field}`;
}

const PATCH_FIELDS: readonly FilingField[] = [
  'mission',
  'description',
  'website',
  'donate_url',
  'match_vector',
];

/** Thrown by a store when the import's function or columns are not in the database. */
export class MissingMigrationError extends Error {
  constructor() {
    super(
      `The database does not have the filing import's function or columns yet. Apply ${FILING_MIGRATION_FILE} first, then run this again.`,
    );
    this.name = 'MissingMigrationError';
  }
}

/** The database operations the run needs. */
export interface FilingStore {
  /** Throws MissingMigrationError when the migration has not been applied. Writes nothing. */
  assertMigrationApplied(): Promise<void>;
  /** Every irs_status active organization that is not admin_hidden, in EIN order. */
  listCandidates(options: { limit: number | null }): Promise<FilingCandidate[]>;
  /**
   * One organization's patch through apply_filing_enrichment. The two expected values are what
   * this run read. Returns the fields it wrote, and cleared:<field> for each one it took back.
   */
  apply(
    id: string,
    patch: FilingPatch,
    expectedVector: unknown,
    expectedCauseAreas: readonly string[],
    clear: readonly ClearableField[],
  ): Promise<string[]>;
  insertRunLog(row: TablesInsert<'import_logs'>): Promise<void>;
}

/** import_logs.counts for this source. A type alias so it is also a Json object. */
export type FilingRunCounts = {
  examined: number;
  with_filing: number;
  missions: number;
  descriptions: number;
  websites: number;
  donate_links: number;
  websites_retracted: number;
  donate_links_retracted: number;
  vectors_changed: number;
  skipped_claimed: number;
  skipped_edited: number;
  founding_partner_vectors_kept: number;
  sites_rejected: number;
  site_rejections: Record<SiteRejection, number>;
  failed: number;
};

const COUNT_OF_FIELD = {
  mission: 'missions',
  description: 'descriptions',
  website: 'websites',
  donate_url: 'donate_links',
  match_vector: 'vectors_changed',
} as const satisfies Record<FilingField, keyof FilingRunCounts>;

const REJECTION_LABELS: Readonly<Record<SiteRejection, string>> = {
  invalid_url: 'not a web address',
  robots: 'robots.txt says no',
  unreachable: 'unreachable',
  http_error: 'HTTP error',
  not_html: 'not a web page',
  parked: 'parked or placeholder',
  name_missing: 'organization not named on the page',
};

function emptyCounts(): FilingRunCounts {
  return {
    examined: 0,
    with_filing: 0,
    missions: 0,
    descriptions: 0,
    websites: 0,
    donate_links: 0,
    websites_retracted: 0,
    donate_links_retracted: 0,
    vectors_changed: 0,
    skipped_claimed: 0,
    skipped_edited: 0,
    founding_partner_vectors_kept: 0,
    sites_rejected: 0,
    site_rejections: {
      invalid_url: 0,
      robots: 0,
      unreachable: 0,
      http_error: 0,
      not_html: 0,
      parked: 0,
      name_missing: 0,
    },
    failed: 0,
  };
}

/** One organization's line in --report: the would-be patch and what led to it. */
export interface FilingReportEntry {
  id: string;
  ein: string;
  name: string;
  skipped: 'claimed' | 'failed' | null;
  error: string | null;
  filing: { form: string; taxPeriod: string; objectId: string } | null;
  postcard: { taxYear: number | null; terminated: boolean } | null;
  /** The newest filing says the organization has wound up, so no site was looked at. */
  dissolved: boolean;
  /** label is the filing the address came from, null when a stored website was only scanned. */
  site: {
    address: string;
    label: string | null;
    fromCache: boolean;
    result: SiteCheckResult;
  } | null;
  patch: FilingPatch | null;
  /** What this run takes back, or a real run would on a dry run. */
  clear: ClearableField[];
  /** The fields written and cleared:<field> taken back, or what a real run would on a dry run. */
  written: string[];
  keptAsEdited: FilingField[];
}

export interface RunFilingEnrichmentOptions {
  store: FilingStore;
  /** Downloads, returns and site checks live here: .cache/irs-filings in the command. */
  cacheDir: string;
  limit: number | null;
  /** Work out everything and write nothing to the database. */
  dryRun: boolean;
  /** No website checks: no websites and no Donate links this run. */
  skipSites: boolean;
  /** Check every site again whatever site-checks.json remembers. */
  refreshSites: boolean;
  log: (line: string) => void;
  now: Date;
  concurrency?: number;
  /** For the IRS files. */
  fetchImpl?: typeof fetch;
  /** For the organizations' websites. */
  fetchPage?: PageFetcher;
}

export interface RunFilingEnrichmentResult {
  counts: FilingRunCounts;
  /** One per organization read, in the order the store listed them. */
  entries: FilingReportEntry[];
}

// ---------------------------------------------------------------------------
// The IRS files
// ---------------------------------------------------------------------------

async function isFresh(file: string, maxAgeDays: number, now: Date): Promise<boolean> {
  const info = await stat(file).catch(() => null);
  return info !== null && info.size > 0 && now.getTime() - info.mtimeMs <= maxAgeDays * DAY_MS;
}

async function isSaved(file: string): Promise<boolean> {
  const info = await stat(file).catch(() => null);
  return info !== null && info.size > 0;
}

/** Through a temporary name, so a run that dies part way cannot leave half a file to be trusted. */
async function writeThroughTemporary(
  file: string,
  write: (temporary: string) => Promise<void>,
): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await write(temporary);
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

/** False when the IRS has no such file: it answers a missing name by redirecting to its 404 page. */
async function downloadFile(url: string, file: string, fetchImpl: typeof fetch): Promise<boolean> {
  const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { redirect: 'manual', signal });
    if (response.status === 404 || (response.status >= 300 && response.status < 400)) {
      await response.body?.cancel().catch(() => undefined);
      return false;
    }
    if (!response.ok || !response.body) throw new Error(`the IRS answered ${response.status}`);
    const body = Readable.fromWeb(response.body as unknown as NodeReadableStream);
    await writeThroughTemporary(file, (temporary) =>
      pipeline(body, createWriteStream(temporary), { signal }),
    );
    return true;
  } catch (error) {
    throw new Error(`Download of ${url} failed: ${errorMessage(error)}`);
  }
}

interface IrsFileDeps {
  cacheDir: string;
  now: Date;
  fetchImpl: typeof fetch;
  log: (line: string) => void;
}

async function indexFile(year: number, deps: IrsFileDeps): Promise<string | null> {
  const file = path.join(deps.cacheDir, `index_${year}.csv`);
  if (await isFresh(file, IRS_FILE_MAX_AGE_DAYS, deps.now)) return file;
  deps.log(`Downloading the ${year} e-file index`);
  if (await downloadFile(filingIndexUrl(year), file, deps.fetchImpl)) return file;
  // The IRS says there is no such file today. The copy from an earlier run still lists that year's
  // returns, and passing over the year could put an older return in place of a newer one.
  if (!(await isSaved(file))) return null;
  deps.log(`The IRS has no ${year} e-file index today, so using the copy already saved`);
  return file;
}

async function postcardFile(deps: IrsFileDeps): Promise<string> {
  const file = path.join(deps.cacheDir, POSTCARD_FILE_NAME);
  if (await isFresh(file, IRS_FILE_MAX_AGE_DAYS, deps.now)) return file;
  deps.log('Downloading the Form 990-N file');
  const source = httpByteSource(EPOSTCARD_URL, {
    fetch: deps.fetchImpl,
    timeoutMs: DOWNLOAD_TIMEOUT_MS,
  });
  const directory = await readZipDirectory(source);
  const entry = directory.get(POSTCARD_FILE_NAME) ?? [...directory.values()][0];
  if (!entry) throw new Error(`${EPOSTCARD_URL} has nothing in it`);
  const bytes = await readZipEntry(source, entry);
  await writeThroughTemporary(file, (temporary) => writeFile(temporary, bytes));
  return file;
}

/** The file's lines, read a chunk at a time: at 286 MB it is too big to want as one string. */
function* fileLines(file: string): Generator<string> {
  const descriptor = openSync(file, 'r');
  try {
    const chunk = Buffer.allocUnsafe(LINE_CHUNK_BYTES);
    const decoder = new StringDecoder('utf8');
    let tail = '';
    for (;;) {
      const read = readSync(descriptor, chunk, 0, chunk.length, null);
      if (read === 0) break;
      const text = tail + decoder.write(chunk.subarray(0, read));
      let start = 0;
      for (let end = text.indexOf('\n'); end >= 0; end = text.indexOf('\n', start)) {
        yield text.slice(start, end);
        start = end + 1;
      }
      tail = text.slice(start);
    }
    tail += decoder.end();
    if (tail) yield tail;
  } finally {
    closeSync(descriptor);
  }
}

interface FilingSources {
  filings: Map<string, FilingRef>;
  postcards: Map<string, PostcardFiling>;
  indexYears: number[];
}

async function loadFilingSources(
  wanted: ReadonlySet<string>,
  deps: IrsFileDeps,
): Promise<FilingSources> {
  const refs: FilingRef[] = [];
  const indexYears: number[] = [];
  const thisYear = deps.now.getUTCFullYear();
  for (
    let year = thisYear;
    indexYears.length < INDEX_YEARS && year > thisYear - INDEX_YEARS_TRIED;
    year -= 1
  ) {
    const file = await indexFile(year, deps);
    if (file === null) continue;
    indexYears.push(year);
    refs.push(...parseFilingIndex(await readFile(file, 'utf8'), year, wanted));
  }
  if (indexYears.length === 0) {
    throw new Error(`The IRS has no e-file index for ${thisYear} or the years before it.`);
  }
  return {
    filings: latestFilings(refs),
    postcards: latestPostcards(fileLines(await postcardFile(deps)), wanted),
    indexYears,
  };
}

// ---------------------------------------------------------------------------
// Remembered site checks
// ---------------------------------------------------------------------------

interface RememberedCheck {
  version: number;
  checkedAt: string;
  result: SiteCheckResult;
}

type RejectedCheck = Extract<SiteCheckResult, { status: 'rejected' }>;

function httpStatusOf(result: RejectedCheck): number | null {
  const found = result.reason === 'http_error' ? /^HTTP (\d{3})$/.exec(result.detail ?? '') : null;
  return found ? Number(found[1]) : null;
}

/** A site that did not answer, or answered that it is busy, may be fine by the next run. */
function isTemporaryRejection(result: RejectedCheck): boolean {
  const status = httpStatusOf(result);
  return result.reason === 'unreachable' || status === 429 || (status !== null && status >= 500);
}

function isSiteCheckResult(value: unknown): value is SiteCheckResult {
  const result = value as { status?: unknown; website?: unknown; reason?: unknown } | null;
  return result?.status === 'ok'
    ? typeof result.website === 'string'
    : result?.status === 'rejected' && typeof result.reason === 'string';
}

/**
 * site-checks.json: normalized address, then organization name, then the result. A result answers
 * for one name, because the check asks whether the page names that organization. Two organizations
 * that file one address can get different answers, and neither may inherit the other's.
 */
class SiteCheckCache {
  private readonly sites = new Map<string, Map<string, RememberedCheck>>();
  private unsaved = 0;

  private constructor(
    private readonly file: string,
    private readonly now: Date,
    private readonly refresh: boolean,
  ) {}

  static async open(
    file: string,
    now: Date,
    refresh: boolean,
    log: (line: string) => void,
  ): Promise<SiteCheckCache> {
    const cache = new SiteCheckCache(file, now, refresh);
    const text = await readFile(file, 'utf8').catch(() => null);
    if (text === null) return cache;
    try {
      cache.load(JSON.parse(text));
    } catch {
      log(`${SITE_CHECKS_FILE_NAME} could not be read, so every site will be checked`);
    }
    return cache;
  }

  private load(saved: unknown): void {
    const oldest = this.now.getTime() - SITE_CHECK_MAX_AGE_DAYS * DAY_MS;
    for (const [address, names] of Object.entries(saved as object)) {
      for (const [name, check] of Object.entries(names as object) as [string, RememberedCheck][]) {
        if (check?.version !== SITE_CHECK_VERSION) continue;
        if (!isSiteCheckResult(check.result) || !(Date.parse(check.checkedAt) >= oldest)) continue;
        this.remember(address, name, check);
      }
    }
  }

  private remember(address: string, name: string, check: RememberedCheck): void {
    let names = this.sites.get(address);
    if (!names) {
      names = new Map();
      this.sites.set(address, names);
    }
    names.set(name, check);
  }

  get(address: string, name: string): SiteCheckResult | null {
    if (this.refresh) return null;
    return this.sites.get(address)?.get(name)?.result ?? null;
  }

  set(address: string, name: string, result: SiteCheckResult): void {
    // A site that did not answer today may answer tomorrow, so the next run asks it again.
    if (result.status === 'rejected' && isTemporaryRejection(result)) return;
    this.remember(address, name, {
      version: SITE_CHECK_VERSION,
      checkedAt: this.now.toISOString(),
      result,
    });
    this.unsaved += 1;
  }

  async save(): Promise<void> {
    this.unsaved = 0;
    const saved = Object.fromEntries(
      [...this.sites].map(([address, names]) => [address, Object.fromEntries(names)]),
    );
    await writeThroughTemporary(this.file, (temporary) =>
      writeFile(temporary, JSON.stringify(saved)),
    );
  }

  /** A long crawl that dies should keep most of what it learned. */
  async saveIfDue(): Promise<void> {
    if (this.unsaved >= SITE_CHECKS_SAVE_EVERY) await this.save();
  }
}

/** Every page asked for once, so organizations that share an address cost one crawl. */
function rememberingPages(fetchPage: PageFetcher): PageFetcher {
  const pages = new Map<string, ReturnType<PageFetcher>>();
  return (url) => {
    let page = pages.get(url);
    if (!page) {
      page = fetchPage(url);
      pages.set(url, page);
    }
    return page;
  };
}

// ---------------------------------------------------------------------------
// What one organization gets
// ---------------------------------------------------------------------------

function isBlank(value: string | null): boolean {
  return value === null || value.trim() === '';
}

/**
 * The fill rule, and the one apply_filing_enrichment holds: a blank or the import's own value, and
 * never a field a person removed.
 */
function importMayWrite(org: FilingCandidate, field: TextField): boolean {
  if (org.filing_removed.includes(field)) return false;
  return isBlank(org[field]) || org[`${field}_source` as const] !== null;
}

/** The tax year a source label names, or null for a source that is not a label. */
function labelYear(source: string | null): number | null {
  const found = source === null ? null : /tax year (\d{4})$/.exec(source);
  return found ? Number(found[1]) : null;
}

/** True when the label names an older tax year than the one already stored. */
function isOlderThanStored(label: string, stored: string | null): boolean {
  const year = labelYear(label);
  const storedYear = labelYear(stored);
  return year !== null && storedYear !== null && year < storedYear;
}

/** Zero when neither filing names a year, so a filing with no year only ties another like it. */
function newestFilingYear(filed: FiledReturn | null, postcard: PostcardFiling | null): number {
  return Math.max(filed?.taxYear ?? 0, postcard?.taxYear ?? 0);
}

/** True when the newest filing says so. An older final return can be followed by a revival. */
function isDissolved(filed: FiledReturn | null, postcard: PostcardFiling | null): boolean {
  const newest = newestFilingYear(filed, postcard);
  return (
    (filed?.finalReturn === true && (filed.taxYear ?? 0) === newest) ||
    (postcard?.terminated === true && (postcard.taxYear ?? 0) === newest)
  );
}

interface FiledWebsite {
  url: string;
  label: string;
}

function websiteFrom(text: string | null, label: string | null): FiledWebsite | null {
  const url = normalizeWebsiteField(text);
  return url !== null && label !== null ? { url, label } : null;
}

/** The newest filing that gives a usable website, and the return when the two share a tax year. */
function filedWebsiteOf(
  filed: FiledReturn | null,
  postcard: PostcardFiling | null,
): FiledWebsite | null {
  const fromReturn = filed
    ? websiteFrom(filed.websiteText, filingSourceLabel(filed.form, filed.taxYear))
    : null;
  const postcardYear = postcard?.taxYear ?? 0;
  const postcardIsCurrent =
    newestFilingYear(filed, postcard) - postcardYear <= POSTCARD_WEBSITE_MAX_YEARS_BEHIND;
  const fromPostcard =
    postcard && !postcard.terminated && postcardIsCurrent
      ? websiteFrom(postcard.websiteText, filingSourceLabel('990-N', postcard.taxYear))
      : null;
  if (!fromReturn || !fromPostcard) return fromReturn ?? fromPostcard;
  return postcardYear > (filed?.taxYear ?? 0) ? fromPostcard : fromReturn;
}

interface SiteTarget {
  /** The normalized address: what is checked, and the key its result is remembered under. */
  address: string;
  /** The filing to credit when the website itself is written. Null when it is only scanned. */
  label: string | null;
}

/** Which site to look at, or null when a look could neither find nor take back anything. */
function siteTargetFor(org: FilingCandidate, filed: FiledWebsite | null): SiteTarget | null {
  if (
    filed &&
    importMayWrite(org, 'website') &&
    !isOlderThanStored(filed.label, org.website_source)
  ) {
    return { address: filed.url, label: filed.label };
  }
  if (org.website === null || isBlank(org.website)) return null;
  // A website someone typed stays as it is, and can still say where the Donate link is. A website
  // the import wrote gets looked at too, because the look is how a site gone bad is found.
  if (!importMayWrite(org, 'donate_url') && org.website_source === null) return null;
  return { address: storedAddress(org.website), label: null };
}

function storedAddress(website: string): string {
  return normalizeWebsiteField(website) ?? website.trim();
}

function seedFor(org: FilingCandidate): MatchVector {
  const seed = seedVectorFromNtee(org.ntee_code, org.revenue_amount);
  if (typeof org.match_vector !== 'object' || org.match_vector === null) return seed;
  // The words say nothing about size, and a stored size can rest on the IRS filing requirement
  // code, which this run does not read. The classifier passes the seed's size straight through.
  for (const key of SIZE_KEYS) {
    const stored = (org.match_vector as Record<string, unknown>)[key];
    if (typeof stored === 'number') seed[key] = stored;
  }
  return seed;
}

function sameVector(vector: MatchVector, stored: unknown): boolean {
  if (typeof stored !== 'object' || stored === null) return false;
  const values = normalizeVector(stored);
  return DIMENSION_KEYS.every((key) => values[key] === vector[key]);
}

/** The same members, whatever the order: the forms send causes in their own. */
function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((value) => right.has(value));
}

interface FilingPlan {
  patch: FilingPatch;
  /** The website and Donate link this run takes back. */
  clear: ClearableField[];
  keptAsEdited: FilingField[];
  foundingPartnerKept: boolean;
}

interface FilingPlanInput {
  org: FilingCandidate;
  checkedAt: string;
  composed: ComposedProfileText | null;
  filedWebsite: FiledWebsite | null;
  site: { target: SiteTarget; result: SiteCheckResult } | null;
  classified: ClassifiedText | null;
  seed: MatchVector;
  siteIsShared: boolean;
  dissolved: boolean;
}

function offerText(
  plan: FilingPlan,
  org: FilingCandidate,
  field: TextField,
  value: string | null,
  source: string | null,
): void {
  if (value === null || source === null || isBlank(value)) return;
  const sourceField = `${field}_source` as const;
  if (!importMayWrite(org, field)) {
    if (org[field] !== value) plan.keptAsEdited.push(field);
    return;
  }
  if (isOlderThanStored(source, org[sourceField])) return;
  if (org[field] === value && org[sourceField] === source) return;
  plan.patch[field] = value;
  plan.patch[sourceField] = source;
}

function offerVector(
  plan: FilingPlan,
  org: FilingCandidate,
  classified: ClassifiedText,
  seed: MatchVector,
): void {
  if (org.founding_partner) {
    plan.foundingPartnerKept = true;
  } else if (
    org.vector_source === null &&
    (!isSeedVector(org.match_vector, seed) ||
      !sameSet(org.cause_areas, causeAreasFromNtee(org.ntee_code)))
  ) {
    plan.keptAsEdited.push('match_vector');
  } else if (
    !sameVector(classified.vector, org.match_vector) ||
    !sameSet(classified.causeAreas, org.cause_areas)
  ) {
    plan.patch.match_vector = classified.vector;
    plan.patch.cause_areas = classified.causeAreas;
    plan.patch.vector_source = VECTOR_SOURCE;
  }
}

const WEBSITE_RETRACTING_REJECTIONS: ReadonlySet<SiteRejection> = new Set([
  'parked',
  'name_missing',
]);

const DONATE_LINK_RETRACTING_REJECTIONS: ReadonlySet<SiteRejection> = new Set([
  ...WEBSITE_RETRACTING_REJECTIONS,
  'not_html',
  'invalid_url',
  'robots',
]);

/** A page that says it is gone. A 403 is as often a wall put up against automated visitors. */
const LASTING_HTTP_STATUSES: ReadonlySet<number> = new Set([404, 410]);

function rejectionCostsDonateLink(result: RejectedCheck): boolean {
  if (DONATE_LINK_RETRACTING_REJECTIONS.has(result.reason)) return true;
  const status = httpStatusOf(result);
  return status !== null && LASTING_HTTP_STATUSES.has(status);
}

/**
 * True when this run's check looked at the site on the profile. A filing can name a new address,
 * and a new address that fails says nothing about the site it would have replaced. The same filing
 * counts as the same site even when the address differs, because a filed address can forward.
 */
function checkedStoredSite(org: FilingCandidate, target: SiteTarget): boolean {
  if (target.label === null || target.label === org.website_source) return true;
  return org.website !== null && siteKey(storedAddress(org.website)) === siteKey(target.address);
}

/** What this run's check takes back. It clears only what is still the import's own. */
function planRetractions(
  plan: FilingPlan,
  org: FilingCandidate,
  site: { target: SiteTarget; result: SiteCheckResult },
  siteIsShared: boolean,
): void {
  if (org.founding_partner) return;
  const { result, target } = site;
  const lostWebsite =
    result.status === 'rejected' &&
    WEBSITE_RETRACTING_REJECTIONS.has(result.reason) &&
    checkedStoredSite(org, target);
  const lostDonateLink =
    result.status === 'ok'
      ? result.donateUrl === null || siteIsShared
      : rejectionCostsDonateLink(result) && checkedStoredSite(org, target);
  if (lostWebsite && org.website_source !== null) plan.clear.push('website');
  if (lostDonateLink && org.donate_url_source !== null) plan.clear.push('donate_url');
}

function planFilingPatch(input: FilingPlanInput): FilingPlan {
  const { org, composed, site, classified } = input;
  const plan: FilingPlan = {
    patch: { filings_checked_at: input.checkedAt },
    clear: [],
    keptAsEdited: [],
    foundingPartnerKept: false,
  };
  if (composed) {
    offerText(plan, org, 'mission', composed.mission, composed.sourceLabel);
    offerText(plan, org, 'description', composed.description, composed.sourceLabel);
  }
  if (
    input.filedWebsite &&
    !importMayWrite(org, 'website') &&
    normalizeWebsiteField(org.website) !== input.filedWebsite.url
  ) {
    plan.keptAsEdited.push('website');
  }
  if (site?.result.status === 'ok') {
    offerText(plan, org, 'website', site.result.website, site.target.label);
    // A site that names more than one organization is not plainly either one's, nor is its Donate
    // button.
    if (!input.siteIsShared) {
      offerText(plan, org, 'donate_url', site.result.donateUrl, site.result.website);
    }
  }
  if (site) planRetractions(plan, org, site, input.siteIsShared);
  if (input.dissolved && !org.founding_partner) {
    if (org.website_source !== null) plan.clear.push('website');
    if (org.donate_url_source !== null) plan.clear.push('donate_url');
  }
  if (classified) offerVector(plan, org, classified, input.seed);
  return plan;
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

/** At most `limit` at a time. A throw stops new work and comes out once what is running settles. */
async function forEachConcurrently<T>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  let stopped = false;
  const worker = async () => {
    while (!stopped && next < items.length) {
      const item = items[next] as T;
      next += 1;
      try {
        await work(item);
      } catch (error) {
        stopped = true;
        throw error;
      }
    }
  };
  const settled = await Promise.allSettled(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  const failure = settled.find((outcome) => outcome.status === 'rejected');
  if (failure) throw failure.reason;
}

interface PreparedOrganization {
  org: FilingCandidate;
  ref: FilingRef | null;
  postcard: PostcardFiling | null;
  dissolved: boolean;
  composed: ComposedProfileText | null;
  filedWebsite: FiledWebsite | null;
  target: SiteTarget | null;
  /** The name on the filing, when it says something the Directory name does not. */
  filerName: string | null;
}

/** Two spellings of a name compare equal when only case and punctuation differ. */
function nameKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** One site however the filings spell it: no scheme, no www, no slash at the end. */
function siteKey(address: string): string {
  return address
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}

/** Organizations by the site they will have checked. One without a site is a group of its own. */
function groupBySite(prepared: readonly PreparedOrganization[]): PreparedOrganization[][] {
  const groups: PreparedOrganization[][] = [];
  const bySite = new Map<string, PreparedOrganization[]>();
  for (const item of prepared) {
    const key = item.target ? siteKey(item.target.address) : null;
    const shared = key === null ? undefined : bySite.get(key);
    if (shared) {
      shared.push(item);
      continue;
    }
    const group = [item];
    groups.push(group);
    if (key !== null) bySite.set(key, group);
  }
  return groups;
}

function rejectionSummary(counts: FilingRunCounts): string {
  return (Object.keys(REJECTION_LABELS) as SiteRejection[])
    .filter((reason) => counts.site_rejections[reason] > 0)
    .map((reason) => `${REJECTION_LABELS[reason]} ${formatCount(counts.site_rejections[reason])}`)
    .join(', ');
}

function summaryLines(options: RunFilingEnrichmentOptions, counts: FilingRunCounts): string[] {
  const rejections = rejectionSummary(counts);
  return [
    options.dryRun
      ? 'Dry run: nothing was written. The counts are what a real run would write.'
      : 'Done.',
    `Organizations examined: ${formatCount(counts.examined)}`,
    `With a filing: ${formatCount(counts.with_filing)}`,
    `Missions: ${formatCount(counts.missions)}`,
    `Descriptions: ${formatCount(counts.descriptions)}`,
    `Websites: ${options.skipSites ? 'not checked' : formatCount(counts.websites)}`,
    `Donate links: ${options.skipSites ? 'not checked' : formatCount(counts.donate_links)}`,
    `Websites taken back: ${options.skipSites ? 'not checked' : formatCount(counts.websites_retracted)}`,
    `Donate links taken back: ${options.skipSites ? 'not checked' : formatCount(counts.donate_links_retracted)}`,
    `Vectors changed: ${formatCount(counts.vectors_changed)}`,
    `Skipped as claimed: ${formatCount(counts.skipped_claimed)}`,
    `Skipped as edited: ${formatCount(counts.skipped_edited)}`,
    `Founding partner vectors left as set: ${formatCount(counts.founding_partner_vectors_kept)}`,
    `Site rejections: ${formatCount(counts.sites_rejected)}${rejections ? ` (${rejections})` : ''}`,
    `Failures: ${formatCount(counts.failed)}`,
  ];
}

/** A log row that cannot be written costs the record, never the work already done. */
async function recordRun(
  options: RunFilingEnrichmentOptions,
  counts: FilingRunCounts,
  note: string,
): Promise<void> {
  try {
    await options.store.insertRunLog({
      source: FILING_IMPORT_SOURCE,
      started_at: options.now.toISOString(),
      finished_at: new Date().toISOString(),
      counts,
      note,
    });
  } catch (error) {
    options.log(`Could not record the run in import_logs: ${errorMessage(error)}`);
  }
}

function runNote(
  options: RunFilingEnrichmentOptions,
  counts: FilingRunCounts,
  indexYears: readonly number[],
): string {
  const rejections = rejectionSummary(counts);
  return [
    indexYears.length > 0 ? `Index years ${indexYears.join(', ')} and the Form 990-N file.` : '',
    options.limit === null ? '' : `Organization limit: ${formatCount(options.limit)}.`,
    options.skipSites ? 'Websites were not checked.' : '',
    rejections ? `Site rejections: ${rejections}.` : '',
    // The Data screen lists only the counts it has labels for, and this is what someone there
    // would want to know.
    counts.websites_retracted + counts.donate_links_retracted > 0
      ? `Taken back: websites ${formatCount(counts.websites_retracted)}, Donate links ${formatCount(counts.donate_links_retracted)}.`
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}

function blankEntry(org: FilingCandidate): FilingReportEntry {
  return {
    id: org.id,
    ein: org.ein,
    name: org.name,
    skipped: null,
    error: null,
    filing: null,
    postcard: null,
    dissolved: false,
    site: null,
    patch: null,
    clear: [],
    written: [],
    keptAsEdited: [],
  };
}

async function executeRun(
  options: RunFilingEnrichmentOptions,
  counts: FilingRunCounts,
): Promise<RunFilingEnrichmentResult> {
  const { store, dryRun, log, now } = options;
  const concurrency = options.concurrency ?? FILING_CONCURRENCY;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const fetchPage = options.fetchPage ?? createPageFetcher();
  const checkedAt = now.toISOString();

  // Downloads and the read of every return come before the first write, so find out now.
  if (!dryRun) await store.assertMigrationApplied();

  const candidates = await store.listCandidates({ limit: options.limit });
  counts.examined = candidates.length;
  log(`${formatCount(candidates.length)} organizations to examine${dryRun ? ', dry run' : ''}`);

  const nameCounts = new Map<string, number>();
  for (const org of candidates) {
    const key = nameKey(org.name);
    nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
  }
  const isSharedName = (name: string): boolean => (nameCounts.get(nameKey(name)) ?? 0) > 1;

  const entries = new Map<string, FilingReportEntry>();
  const unclaimed: FilingCandidate[] = [];
  for (const org of candidates) {
    if (org.claimed_by === null) {
      unclaimed.push(org);
    } else {
      counts.skipped_claimed += 1;
      entries.set(org.id, { ...blankEntry(org), skipped: 'claimed' });
    }
  }

  const sources: FilingSources =
    unclaimed.length > 0
      ? await loadFilingSources(new Set(unclaimed.map((org) => org.ein)), {
          cacheDir: options.cacheDir,
          now,
          fetchImpl,
          log,
        })
      : { filings: new Map(), postcards: new Map(), indexYears: [] };
  const reader = new EfileReader({
    cacheDir: path.join(options.cacheDir, RETURNS_DIR_NAME),
    fetch: fetchImpl,
  });
  const siteChecks = options.skipSites
    ? null
    : await SiteCheckCache.open(
        path.join(options.cacheDir, SITE_CHECKS_FILE_NAME),
        now,
        options.refreshSites,
        log,
      );

  const countFailure = (org: FilingCandidate, error: unknown): void => {
    counts.failed += 1;
    const message = errorMessage(error);
    log(`${org.ein} ${org.name}: failed, ${message}`);
    entries.set(org.id, { ...blankEntry(org), skipped: 'failed', error: message });
  };

  const prepare = async (org: FilingCandidate): Promise<PreparedOrganization> => {
    const ref = sources.filings.get(org.ein) ?? null;
    const postcard = sources.postcards.get(org.ein) ?? null;
    if (ref || postcard) counts.with_filing += 1;
    const filed = ref ? parseFiledReturn(await reader.read(ref), ref.objectId) : null;
    if (filed && filed.ein !== org.ein) {
      throw new Error(`Return ${filed.objectId} was filed under EIN ${filed.ein}`);
    }
    // An organization that has wound up gets no website and no Donate link, whichever filing or
    // person supplied the address.
    const dissolved = isDissolved(filed, postcard);
    const filedWebsite = dissolved ? null : filedWebsiteOf(filed, postcard);
    const nameOnFiling = filed?.filerName ?? postcard?.legalName ?? null;
    return {
      org,
      ref,
      postcard,
      dissolved,
      filerName: nameOnFiling && nameKey(nameOnFiling) !== nameKey(org.name) ? nameOnFiling : null,
      composed: filed ? composeProfileText(filed, org.name) : null,
      filedWebsite,
      target: options.skipSites || dissolved ? null : siteTargetFor(org, filedWebsite),
    };
  };

  const checkItem = async (
    item: PreparedOrganization,
    pages: PageFetcher,
  ): Promise<FilingReportEntry['site']> => {
    const { org, target } = item;
    let site: FilingReportEntry['site'] = null;
    if (target) {
      const remembered = siteChecks?.get(target.address, org.name) ?? null;
      const result =
        remembered ??
        (await checkSite(
          {
            name: org.name,
            website: target.address,
            nameIsShared: isSharedName(org.name),
            filerName: item.filerName,
            filerNameIsShared: item.filerName ? isSharedName(item.filerName) : false,
          },
          { fetchPage: pages },
        ));
      if (!remembered) siteChecks?.set(target.address, org.name, result);
      site = {
        address: target.address,
        label: target.label,
        fromCache: remembered !== null,
        result,
      };
      if (result.status === 'rejected') {
        counts.sites_rejected += 1;
        counts.site_rejections[result.reason] = (counts.site_rejections[result.reason] ?? 0) + 1;
      }
    }
    return site;
  };

  const finish = async (
    item: PreparedOrganization,
    site: FilingReportEntry['site'],
    siteIsShared: boolean,
  ): Promise<void> => {
    const { org, composed, target } = item;

    const seed = seedFor(org);
    // No words of its own, no reading of them: a name alone is not filed text.
    const classified =
      composed && (composed.mission !== null || composed.programs.length > 0)
        ? classifyOrganizationText({
            name: org.name,
            mission: composed.mission,
            programs: composed.programs,
            seed,
          })
        : null;

    const plan = planFilingPatch({
      org,
      checkedAt,
      composed,
      filedWebsite: item.filedWebsite,
      site: target && site ? { target, result: site.result } : null,
      classified,
      seed,
      siteIsShared,
      dissolved: item.dissolved,
    });
    const planned = PATCH_FIELDS.filter((field) => plan.patch[field] !== undefined);
    const written = dryRun
      ? [...planned, ...plan.clear.map(clearedName)]
      : await store.apply(org.id, plan.patch, org.match_vector, org.cause_areas, plan.clear);

    for (const field of PATCH_FIELDS) {
      if (written.includes(field)) counts[COUNT_OF_FIELD[field]] += 1;
    }
    if (written.includes(clearedName('website'))) counts.websites_retracted += 1;
    if (written.includes(clearedName('donate_url'))) counts.donate_links_retracted += 1;
    // The function refused what the plan allowed: someone edited or claimed it during the run.
    const keptAsEdited = [
      ...plan.keptAsEdited,
      ...planned.filter((field) => !written.includes(field)),
      ...plan.clear.filter((field) => !written.includes(clearedName(field))),
    ];
    if (keptAsEdited.length > 0) counts.skipped_edited += 1;
    if (plan.foundingPartnerKept) counts.founding_partner_vectors_kept += 1;

    entries.set(org.id, {
      ...blankEntry(org),
      filing: item.ref
        ? { form: item.ref.form, taxPeriod: item.ref.taxPeriod, objectId: item.ref.objectId }
        : null,
      postcard: item.postcard
        ? { taxYear: item.postcard.taxYear, terminated: item.postcard.terminated }
        : null,
      dissolved: item.dissolved,
      site,
      patch: plan.patch,
      clear: plan.clear,
      written,
      keptAsEdited,
    });
  };

  const prepared: PreparedOrganization[] = [];
  await forEachConcurrently(unclaimed, concurrency, async (org) => {
    try {
      prepared.push(await prepare(org));
    } catch (error) {
      countFailure(org, error);
    }
  });

  let finished = 0;
  await forEachConcurrently(groupBySite(prepared), concurrency, async (group) => {
    // Held only as long as the group, because a page can be 2 MB and there are thousands of sites.
    const pages = group.length > 1 ? rememberingPages(fetchPage) : fetchPage;
    const sites = new Map<PreparedOrganization, FilingReportEntry['site']>();
    for (const item of group) {
      try {
        sites.set(item, await checkItem(item, pages));
      } catch (error) {
        countFailure(item.org, error);
      }
    }
    const named = [...sites.values()].filter((site) => site?.result.status === 'ok').length;
    for (const item of group) {
      if (sites.has(item)) {
        try {
          await finish(item, sites.get(item) ?? null, named > 1);
        } catch (error) {
          if (error instanceof MissingMigrationError) throw error;
          countFailure(item.org, error);
        }
      }
      finished += 1;
      if (finished % PROGRESS_EVERY === 0) {
        log(
          `${formatCount(finished)} of ${formatCount(prepared.length)} done, ${formatCount(counts.failed)} failed`,
        );
      }
    }
    await siteChecks?.saveIfDue().catch((error: unknown) => {
      log(`Could not save ${SITE_CHECKS_FILE_NAME}: ${errorMessage(error)}`);
    });
  });

  await siteChecks?.save().catch((error: unknown) => {
    log(`Could not save ${SITE_CHECKS_FILE_NAME}: ${errorMessage(error)}`);
  });
  if (!dryRun) await recordRun(options, counts, runNote(options, counts, sources.indexYears));
  for (const line of summaryLines(options, counts)) log(line);

  return {
    counts,
    entries: candidates.flatMap((org) => entries.get(org.id) ?? []),
  };
}

/**
 * Run the import. A run that stops part way leaves an import_logs row with the counts so far,
 * unless it was a dry run or the migration is what is missing, when there is nothing to record.
 */
export async function runFilingEnrichment(
  options: RunFilingEnrichmentOptions,
): Promise<RunFilingEnrichmentResult> {
  const counts = emptyCounts();
  try {
    return await executeRun(options, counts);
  } catch (error) {
    if (!options.dryRun && !(error instanceof MissingMigrationError)) {
      await recordRun(options, counts, `Stopped: ${errorMessage(error)}`);
    }
    throw error;
  }
}

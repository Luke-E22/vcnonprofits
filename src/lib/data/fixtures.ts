// Preview mode: the DataSource that reads data/fixtures so the site is browsable on a laptop with
// no database. It mirrors the semantics of the SQL functions in supabase/migrations as closely as
// plain JavaScript allows; where the SQL uses full text search and trigram similarity, this file
// approximates them with token and substring matching and says so.
//
// Files it reads, all under data/fixtures:
//   organizations.json   an array of organizations Row objects, written by the seed unit from the
//                        IRS file. Loaded lazily at call time and cached; when it is missing every
//                        organization read comes back empty and one warning is logged.
//   news.json            three sample stories that say they are samples (this unit)
//   policy-positions.json the first position, a draft exactly as supabase/seed.sql seeds it; a
//                        preview page reads it with includeDrafts (this unit)
//   settings.json        the match.* and featured.* keys with the seed values (this unit)
//   sign-ons.json        empty: no organization has signed anything yet (this unit)
//   stats.json           the stats.* keys, written by the seed unit when it runs
// Quiz results are written to .cache/quiz-results/<id>.json, which git ignores.
//
// Every read applies the public rules the Supabase backend asks the database for: an organization
// is shown while it is active and not admin_hidden, and a News story while it is published, due,
// not moderated, and either a coalition announcement or from an organization that is shown.

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { causeLabel } from '@/data/cause-areas';
import type { OrgCandidate } from '@/lib/match/types';
import type { NewsItem, Organization, PolicyPosition, QuizResult } from '@/lib/supabase/types';

import {
  canActOn,
  clampPickLimit,
  compareNewsNewestFirst,
  einDigits,
  hasStoryPage,
  isPublicNews,
  isPublicOrganization,
  isPublicSettingKey,
  isUuid,
  normalizeNewsParams,
  normalizeSearchParams,
  orderByIds,
  policyStatuses,
  toMatchResultOrganization,
  toOrgCandidate,
  toOrgCardData,
  toOrgPick,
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
  type NewsOrganizationRef,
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

export const FIXTURES_DIR = path.join('data', 'fixtures');
export const QUIZ_RESULTS_CACHE_DIR = path.join('.cache', 'quiz-results');

export const ORGANIZATIONS_MISSING_WARNING =
  'Preview mode: data/fixtures/organizations.json is missing, so the Directory and Donor Match are empty until the seed unit writes it.';

/** A story in data/fixtures/news.json: a news_items row that names its organization by slug. */
export type NewsFixtureRow = Omit<NewsItem, 'org_id'> & {
  org_id?: string | null;
  /** The founding partner's slug, or null for a coalition announcement. */
  org_slug?: string | null;
  /** Shown when organizations.json is missing, so the feed still names its source. */
  org_name?: string | null;
};

/** A row in data/fixtures/sign-ons.json: a position and an organization, both by slug. */
export interface SignOnFixtureRow {
  id?: string;
  position_slug: string;
  org_slug: string;
  /** Fallbacks for when organizations.json is missing. */
  org_name?: string | null;
  org_city?: string | null;
  signed_at: string;
}

export interface FixtureLog {
  warn(message: string): void;
}

export interface FixtureDataSourceOptions {
  /** Where the fixture JSON lives. Defaults to data/fixtures under the working directory. */
  fixturesDir?: string;
  /** Where quiz results are written. Defaults to .cache/quiz-results under the working directory. */
  cacheDir?: string;
  now?: () => Date;
  log?: FixtureLog;
  /** Inline data instead of files, for tests. */
  organizations?: Organization[];
  news?: NewsFixtureRow[];
  policyPositions?: PolicyPosition[];
  signOns?: SignOnFixtureRow[];
  settings?: Record<string, unknown>;
  stats?: unknown;
}

interface SignOnRecord {
  id: string;
  position_id: string;
  org_id: string | null;
  signed_at: string;
  /** Null when the organization is no longer public: the signature counts, the name is not listed. */
  organization: SignedOrganization | null;
}

interface SearchDocument {
  name: string[];
  mission: string[];
  other: string[];
  /** The name's trigrams, for the similarity fallback. */
  trigrams: Set<string>;
}

interface Store {
  organizations: Organization[];
  byId: Map<string, Organization>;
  bySlug: Map<string, Organization>;
  documents: Map<string, SearchDocument>;
  news: NewsItemWithOrg[];
  positions: PolicyPosition[];
  signOns: SignOnRecord[];
  settings: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// File reading
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The parsed JSON, or undefined when the file does not exist. Other errors propagate. */
async function readJson(file: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  return JSON.parse(text) as unknown;
}

/** The rows of a fixture file: a bare array, or an object with an items (or rows) array. */
function itemsOf(parsed: unknown): unknown[] {
  if (Array.isArray(parsed)) return parsed;
  if (isRecord(parsed)) {
    for (const key of ['items', 'rows']) {
      if (Array.isArray(parsed[key])) return parsed[key] as unknown[];
    }
  }
  return [];
}

function text(value: unknown, fallback: string | null = null): string | null {
  return typeof value === 'string' ? value : fallback;
}

function bool(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/** A stable stand-in id for a fixture row that has none, built from its EIN. */
function fixtureIdFromEin(ein: string): string {
  return `00000000-0000-4000-8000-${ein.replace(/\D/g, '').padStart(12, '0').slice(-12)}`;
}

/** Fill every organizations column so a partial fixture row still has the Row shape. */
function coerceOrganization(raw: unknown): Organization | null {
  if (!isRecord(raw)) return null;
  const ein = text(raw.ein);
  const slug = text(raw.slug);
  const name = text(raw.name);
  if (!ein || !slug || !name) return null;
  const createdAt = text(raw.created_at) ?? new Date(0).toISOString();
  return {
    id: text(raw.id) ?? fixtureIdFromEin(ein),
    ein,
    slug,
    name,
    sort_name: text(raw.sort_name),
    street: text(raw.street),
    city: text(raw.city),
    state: text(raw.state),
    zip: text(raw.zip),
    city_normalized: text(raw.city_normalized),
    website: text(raw.website),
    phone: text(raw.phone),
    mission: text(raw.mission),
    description: text(raw.description),
    logo_path: text(raw.logo_path),
    ntee_code: text(raw.ntee_code),
    cause_areas: strings(raw.cause_areas),
    subsection: text(raw.subsection),
    foundation_code: text(raw.foundation_code),
    revenue_amount: num(raw.revenue_amount),
    revenue_band: text(raw.revenue_band),
    revenue_source: text(raw.revenue_source) ?? 'irs_bmf',
    revenue_tax_period: text(raw.revenue_tax_period),
    propublica_url: text(raw.propublica_url),
    propublica_checked_at: text(raw.propublica_checked_at),
    ruling_year: num(raw.ruling_year),
    irs_status: text(raw.irs_status) ?? 'active',
    claimed_by: text(raw.claimed_by),
    verified: bool(raw.verified),
    verified_at: text(raw.verified_at),
    admin_hidden: bool(raw.admin_hidden),
    merged_into: text(raw.merged_into),
    featured: bool(raw.featured),
    featured_comped: bool(raw.featured_comped),
    founding_partner: bool(raw.founding_partner),
    donate_url: text(raw.donate_url),
    donor_match_eligible: bool(raw.donor_match_eligible, true),
    match_vector: isRecord(raw.match_vector)
      ? (raw.match_vector as Organization['match_vector'])
      : null,
    cities_served: strings(raw.cities_served),
    countywide: bool(raw.countywide),
    source: text(raw.source) ?? 'irs_bmf',
    irs_last_seen_at: text(raw.irs_last_seen_at),
    search_tsv: null,
    created_at: createdAt,
    updated_at: text(raw.updated_at) ?? createdAt,
  };
}

function coercePolicyPosition(raw: unknown): PolicyPosition | null {
  if (!isRecord(raw)) return null;
  const slug = text(raw.slug);
  const title = text(raw.title);
  if (!slug || !title) return null;
  const createdAt = text(raw.created_at) ?? new Date(0).toISOString();
  return {
    id: text(raw.id) ?? randomUUID(),
    slug,
    title,
    summary: text(raw.summary),
    position_md: text(raw.position_md),
    evidence_md: text(raw.evidence_md),
    ask_md: text(raw.ask_md),
    status: text(raw.status) ?? 'draft',
    deadline: text(raw.deadline),
    created_at: createdAt,
    updated_at: text(raw.updated_at) ?? createdAt,
  };
}

function coerceNewsRow(raw: unknown): NewsFixtureRow | null {
  if (!isRecord(raw)) return null;
  const headline = text(raw.headline);
  if (!headline) return null;
  const createdAt = text(raw.created_at) ?? new Date(0).toISOString();
  return {
    id: text(raw.id) ?? randomUUID(),
    org_id: text(raw.org_id),
    org_slug: text(raw.org_slug),
    org_name: text(raw.org_name),
    slug: text(raw.slug),
    headline,
    excerpt: text(raw.excerpt),
    body: text(raw.body),
    url: text(raw.url),
    external: bool(raw.external),
    category: text(raw.category),
    featured: bool(raw.featured),
    status: text(raw.status) ?? 'published',
    moderated: bool(raw.moderated),
    source: text(raw.source) ?? 'member',
    published_at: text(raw.published_at),
    rss_guid: text(raw.rss_guid),
    created_at: createdAt,
    updated_at: text(raw.updated_at) ?? createdAt,
  };
}

function coerceSignOnRow(raw: unknown): SignOnFixtureRow | null {
  if (!isRecord(raw)) return null;
  const positionSlug = text(raw.position_slug);
  const orgSlug = text(raw.org_slug);
  if (!positionSlug || !orgSlug) return null;
  return {
    id: text(raw.id) ?? undefined,
    position_slug: positionSlug,
    org_slug: orgSlug,
    org_name: text(raw.org_name),
    org_city: text(raw.org_city),
    signed_at: text(raw.signed_at) ?? new Date(0).toISOString(),
  };
}

/** The values of settings.json: an object with a values map, or a bare key to value map. */
function settingsOf(parsed: unknown): Record<string, unknown> {
  if (!isRecord(parsed)) return {};
  if (isRecord(parsed.values)) return { ...parsed.values };
  const values: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (key !== '_comment') values[key] = value;
  }
  return values;
}

/**
 * The stats.* entries of stats.json, whichever shape the seed wrote: an array of statsForSettings
 * rows ({ key, value, source }), an object holding such an array, or a key to value map. A row with
 * a source is kept as { value, source } so getStats can show the caption the seed generated.
 */
export function statsEntriesOf(parsed: unknown): Record<string, unknown> {
  const entries: Record<string, unknown> = {};
  const rows = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed)
      ? (['items', 'rows', 'stats'].map((key) => parsed[key]).find(Array.isArray) ?? null)
      : null;
  if (rows) {
    for (const row of rows) {
      if (!isRecord(row) || typeof row.key !== 'string') continue;
      entries[row.key] =
        typeof row.source === 'string' ? { value: row.value, source: row.source } : row.value;
    }
    return entries;
  }
  if (isRecord(parsed)) {
    for (const [key, value] of Object.entries(parsed)) {
      if (key.startsWith('stats.')) entries[key] = value;
    }
  }
  return entries;
}

// ---------------------------------------------------------------------------
// Search: an approximation of search_organizations (SPEC 5.4)
// ---------------------------------------------------------------------------

/** English words websearch_to_tsquery drops. A short list is enough for a preview. */
const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'as',
  'at',
  'by',
  'for',
  'in',
  'of',
  'on',
  'or',
  'the',
  'to',
  'with',
]);

/** Lower-case ASCII words, possessives dropped ("children's" is the word "children"). */
function words(value: string | null | undefined): string[] {
  return (value ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/(?<=[a-z0-9])'s\b/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * A crude stem so "foods" meets "food", "services" meets "service" and "families" meets "family",
 * in the spirit of the english config. Short words and words ending in ss, us or is stay as
 * they are (class, campus, crisis).
 */
function stem(word: string): string {
  if (word.length <= 3) return word;
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (/(ss|us|is)$/.test(word)) return word;
  if (/(ses|xes|zes|ches|shes)$/.test(word)) return word.slice(0, -2);
  if (word.endsWith('s')) return word.slice(0, -1);
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith('ed')) return word.slice(0, -2);
  return word;
}

function searchTerms(value: string | null | undefined): string[] {
  return words(value)
    .filter((word) => !STOP_WORDS.has(word))
    .map(stem);
}

/**
 * How many characters a document word may run past a query term and still count as that term.
 * It covers what the crude stem misses of the Snowball stemmer (musical for music, educational
 * for education, children for child) without letting art reach artificial or article.
 */
const PREFIX_SLACK = 3;

/**
 * A query term matches a document word when the stems are equal, or when the term is a prefix of
 * the word within PREFIX_SLACK characters. Never the other way round: a word that is a prefix of
 * the term (art for artificial, ventura for ventures) is not a hit, as it is not in Postgres.
 */
function termMatchesWord(word: string, term: string): boolean {
  if (word === term) return true;
  if (term.length < 3) return false;
  return word.startsWith(term) && word.length - term.length <= PREFIX_SLACK;
}

function hits(doc: string[], term: string): boolean {
  return doc.some((word) => termMatchesWord(word, term));
}

/**
 * The trigrams pg_trgm extracts: each word lower-cased, padded with two spaces before and one
 * after, cut into runs of three characters, as a set.
 */
function trigramsOf(value: string | null | undefined): Set<string> {
  const set = new Set<string>();
  for (const word of words(value)) {
    const padded = `  ${word} `;
    for (let i = 0; i + 3 <= padded.length; i++) set.add(padded.slice(i, i + 3));
  }
  return set;
}

/** pg_trgm similarity: shared trigrams over the union, 0 to 1. */
function trigramSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const trigram of a) if (b.has(trigram)) shared += 1;
  return shared / (a.size + b.size - shared);
}

/** pg_trgm's default similarity threshold, which the name % q operator in search_organizations uses. */
const SIMILARITY_THRESHOLD = 0.3;

/** What search_tsv indexes: name (A), mission (B), city and cause areas (C), plus the name's trigrams. */
function searchDocument(org: Organization): SearchDocument {
  const causes = org.cause_areas.flatMap((cause) => [...words(cause), ...words(causeLabel(cause))]);
  return {
    name: searchTerms(org.name),
    mission: searchTerms(org.mission),
    other: [
      ...searchTerms(org.city_normalized),
      ...causes.filter((w) => !STOP_WORDS.has(w)).map(stem),
    ],
    trigrams: trigramsOf(org.name),
  };
}

/** Every term must appear somewhere (websearch AND). Name hits rank above mission above the rest. */
function fullTextScore(doc: SearchDocument, terms: string[]): number | null {
  if (terms.length === 0) return null;
  let weighted = 0;
  for (const term of terms) {
    if (hits(doc.name, term)) weighted += 0.5;
    else if (hits(doc.mission, term)) weighted += 0.3;
    else if (hits(doc.other, term)) weighted += 0.2;
    else return null;
  }
  return 1 + weighted / terms.length;
}

/**
 * The trigram fallback (name % q, scored by similarity(name, q)): the name's similarity to the
 * whole query when it reaches the threshold, else null. A typo such as "Startp Ventura" still
 * finds Startup Ventura; a short common word such as "the" reaches no name of any length.
 */
function similarityScore(doc: SearchDocument, queryTrigrams: Set<string>): number | null {
  const similarity = trigramSimilarity(doc.trigrams, queryTrigrams);
  return similarity >= SIMILARITY_THRESHOLD ? similarity : null;
}

// ---------------------------------------------------------------------------
// Sitemap helpers
// ---------------------------------------------------------------------------

/** Rows in id order, as the Supabase backend pages them; a new array. */
function inIdOrder<T extends { id: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** A sitemap record, or none for a row without a slug. */
function sitemapRecord(row: { slug: string | null; updated_at?: string | null }): SitemapRecord[] {
  return row.slug ? [{ slug: row.slug, updated_at: row.updated_at ?? null }] : [];
}

// ---------------------------------------------------------------------------
// The data source
// ---------------------------------------------------------------------------

export class FixtureDataSource implements DataSource {
  private readonly fixturesDir: string;
  private readonly cacheDir: string;
  private readonly now: () => Date;
  private readonly log: FixtureLog;
  private readonly inline: Pick<
    FixtureDataSourceOptions,
    'organizations' | 'news' | 'policyPositions' | 'signOns' | 'settings' | 'stats'
  >;
  private store: Promise<Store> | null = null;
  private warnedMissingOrganizations = false;

  constructor(options: FixtureDataSourceOptions = {}) {
    // data/fixtures stays visible to the bundler's file tracing: a Vercel preview deployment runs
    // in preview mode and needs the files beside the function. The quiz results cache is written
    // at run time and holds preview answers and any address typed into Email me my matches, so it
    // is kept out of every traced function bundle (turbopackIgnore); it is only ever read where
    // it was written.
    this.fixturesDir = options.fixturesDir ?? path.join(process.cwd(), FIXTURES_DIR);
    this.cacheDir =
      options.cacheDir ??
      path.join(/*turbopackIgnore: true*/ process.cwd(), QUIZ_RESULTS_CACHE_DIR);
    this.now = options.now ?? (() => new Date());
    this.log = options.log ?? console;
    this.inline = {
      organizations: options.organizations,
      news: options.news,
      policyPositions: options.policyPositions,
      signOns: options.signOns,
      settings: options.settings,
      stats: options.stats,
    };
  }

  /** Forget the cached fixtures so the next call reads the files again. */
  reset(): void {
    this.store = null;
  }

  private file(name: string): string {
    return path.join(this.fixturesDir, name);
  }

  private load(): Promise<Store> {
    if (!this.store) {
      this.store = this.buildStore().catch((error: unknown) => {
        this.store = null;
        throw error;
      });
    }
    return this.store;
  }

  private async loadOrganizations(): Promise<Organization[]> {
    if (this.inline.organizations) return this.inline.organizations;
    const parsed = await readJson(this.file('organizations.json'));
    if (parsed === undefined) {
      if (!this.warnedMissingOrganizations) {
        this.warnedMissingOrganizations = true;
        this.log.warn(ORGANIZATIONS_MISSING_WARNING);
      }
      return [];
    }
    return itemsOf(parsed)
      .map(coerceOrganization)
      .filter((org): org is Organization => org !== null);
  }

  private async loadRows<T>(
    inline: T[] | undefined,
    fileName: string,
    coerce: (raw: unknown) => T | null,
  ): Promise<T[]> {
    if (inline) return inline;
    const parsed = await readJson(this.file(fileName));
    if (parsed === undefined) {
      this.log.warn(`Preview mode: data/fixtures/${fileName} is missing, so it reads as empty.`);
      return [];
    }
    return itemsOf(parsed)
      .map(coerce)
      .filter((row): row is T => row !== null);
  }

  private async loadSettings(): Promise<Record<string, unknown>> {
    const settings = this.inline.settings
      ? { ...this.inline.settings }
      : settingsOf(await readJson(this.file('settings.json')));
    const stats =
      this.inline.stats !== undefined ? this.inline.stats : await readJson(this.file('stats.json'));
    return { ...settings, ...statsEntriesOf(stats) };
  }

  private async buildStore(): Promise<Store> {
    const [organizations, newsRows, positions, signOnRows, settings] = await Promise.all([
      this.loadOrganizations(),
      this.loadRows(this.inline.news, 'news.json', coerceNewsRow),
      this.loadRows(this.inline.policyPositions, 'policy-positions.json', coercePolicyPosition),
      this.loadRows(this.inline.signOns, 'sign-ons.json', coerceSignOnRow),
      this.loadSettings(),
    ]);

    const byId = new Map(organizations.map((org) => [org.id, org]));
    const bySlug = new Map(organizations.map((org) => [org.slug, org]));
    const documents = new Map(organizations.map((org) => [org.id, searchDocument(org)]));

    const news: NewsItemWithOrg[] = newsRows.map((row) => {
      const found =
        (row.org_slug && bySlug.get(row.org_slug)) || (row.org_id && byId.get(row.org_id)) || null;
      // An organization that is no longer public comes back as no organization, as the embedded
      // organization does under RLS, so its stories are left out of every public read.
      const org = visibleOrganization(found);
      const fallback: NewsOrganizationRef | null =
        !found && row.org_slug && row.org_name
          ? { name: row.org_name, slug: row.org_slug, city_normalized: null }
          : null;
      return {
        id: row.id,
        org_id: found?.id ?? row.org_id ?? null,
        slug: row.slug,
        headline: row.headline,
        excerpt: row.excerpt,
        body: row.body,
        url: row.url,
        external: row.external,
        category: row.category,
        featured: row.featured,
        status: row.status,
        moderated: row.moderated,
        source: row.source,
        published_at: row.published_at,
        rss_guid: row.rss_guid,
        created_at: row.created_at,
        updated_at: row.updated_at,
        organization: org
          ? { name: org.name, slug: org.slug, city_normalized: org.city_normalized }
          : fallback,
      };
    });

    const positionBySlug = new Map(positions.map((position) => [position.slug, position]));
    const signOns: SignOnRecord[] = [];
    for (const row of signOnRows) {
      const position = positionBySlug.get(row.position_slug);
      if (!position) continue;
      const org = bySlug.get(row.org_slug) ?? null;
      const organization: SignedOrganization | null = org
        ? isPublicOrganization(org)
          ? { name: org.name, city: org.city_normalized, slug: org.slug }
          : null
        : { name: row.org_name ?? row.org_slug, city: row.org_city ?? null, slug: row.org_slug };
      signOns.push({
        id: row.id ?? randomUUID(),
        position_id: position.id,
        org_id: org?.id ?? null,
        signed_at: row.signed_at,
        organization,
      });
    }

    return { organizations, byId, bySlug, documents, news, positions, signOns, settings };
  }

  // Organizations

  async searchOrganizations(params: SearchOrganizationsParams): Promise<Paged<OrgCardData>> {
    const p = normalizeSearchParams(params);
    const { organizations, documents } = await this.load();
    const ein = einDigits(p.q);
    const terms = searchTerms(p.q);
    const queryTrigrams = trigramsOf(p.q);

    const scored: { org: Organization; score: number }[] = [];
    for (const org of organizations) {
      if (!isPublicOrganization(org)) continue;
      if (p.causes.length > 0 && !org.cause_areas.some((cause) => p.causes.includes(cause)))
        continue;
      if (p.cities && !(org.city_normalized && p.cities.includes(org.city_normalized))) continue;
      if (p.verifiedOnly && !org.verified) continue;
      if (p.size && org.revenue_band !== p.size) continue;

      let score = 0;
      if (p.q) {
        const doc = documents.get(org.id) ?? searchDocument(org);
        const match =
          ein && org.ein === ein
            ? 2
            : (fullTextScore(doc, terms) ?? similarityScore(doc, queryTrigrams));
        if (match === null) continue;
        score = match;
      }
      scored.push({ org, score });
    }

    scored.sort(
      (a, b) =>
        Number(b.org.verified) - Number(a.org.verified) ||
        b.score - a.score ||
        a.org.name.localeCompare(b.org.name),
    );

    const start = (p.page - 1) * p.perPage;
    return {
      items: scored.slice(start, start + p.perPage).map((entry) => toOrgCardData(entry.org)),
      total: scored.length,
      page: p.page,
      perPage: p.perPage,
    };
  }

  async getOrganizationBySlug(slug: string): Promise<Organization | null> {
    const { bySlug } = await this.load();
    return visibleOrganization(bySlug.get(slug.trim()));
  }

  async getOrganizationByEin(ein: string): Promise<Organization | null> {
    const digits = einDigits(ein);
    if (!digits) return null;
    const { organizations } = await this.load();
    return visibleOrganization(organizations.find((org) => org.ein === digits));
  }

  async findOrganizationsByNameOrEin(q: string, limit?: number): Promise<OrgPick[]> {
    const query = q.trim();
    if (query.length < 2) return [];
    const cap = clampPickLimit(limit);
    const { organizations } = await this.load();
    const ein = einDigits(query);
    const lower = query.toLowerCase();
    return organizations
      .filter(isPublicOrganization)
      .filter((org) => (ein ? org.ein === ein : org.name.toLowerCase().includes(lower)))
      .sort((a, b) => Number(b.verified) - Number(a.verified) || a.name.localeCompare(b.name))
      .slice(0, cap)
      .map(toOrgPick);
  }

  async getOrganizationsByIds(ids: readonly string[]): Promise<MatchResultOrganization[]> {
    const wanted = uniqueUuids(ids, ORGANIZATION_IDS_LIMIT);
    if (wanted.length === 0) return [];
    const { organizations } = await this.load();
    return orderByIds(organizations.filter(isPublicOrganization), wanted).map(
      toMatchResultOrganization,
    );
  }

  // Donor Match

  /**
   * Featured is live for a founding partner or an admin comp, as match_candidates derives it
   * without a membership (there is no memberships fixture, so a paid add-on cannot be live here).
   */
  async getMatchCandidates(): Promise<OrgCandidate[]> {
    const { organizations } = await this.load();
    return organizations
      .filter(
        (org) => isPublicOrganization(org) && org.donor_match_eligible && org.match_vector !== null,
      )
      .map((org) =>
        toOrgCandidate(
          { ...org, can_act: canActOn(org) },
          org.founding_partner || org.featured_comped,
        ),
      );
  }

  async saveQuizResult(input: QuizResultInput): Promise<{ id: string }> {
    const id = randomUUID();
    const stamp = this.now().toISOString();
    const row: QuizResult = {
      id,
      answers: { ...input.answers },
      question_bank_version: input.questionBankVersion,
      donor_vector: { ...input.donorVector },
      result_org_ids: [...input.resultOrgIds],
      featured_org_ids: [...input.featuredOrgIds],
      email: input.email ?? null,
      shown_count: input.shownCount ?? null,
      created_at: stamp,
      updated_at: stamp,
    };
    await this.writeQuizResult(row);
    return { id };
  }

  /** Only a canonical UUID becomes a file name, so a crafted id cannot leave the cache directory. */
  private quizResultFile(id: string): string | null {
    return isUuid(id) ? path.join(this.cacheDir, `${id.toLowerCase()}.json`) : null;
  }

  private async writeQuizResult(row: QuizResult): Promise<void> {
    const file = this.quizResultFile(row.id);
    if (!file) throw new Error('quiz result: the id is not a quiz result id.');
    await mkdir(this.cacheDir, { recursive: true });
    await writeFile(file, JSON.stringify(row, null, 2), 'utf8');
  }

  async getQuizResult(id: string): Promise<QuizResult | null> {
    const file = this.quizResultFile(id);
    if (!file) return null;
    const parsed = await readJson(file);
    if (!isRecord(parsed)) return null;
    // A result written before shown_count existed reads as null, as the column does in Postgres.
    return {
      ...(parsed as unknown as QuizResult),
      shown_count: num(parsed.shown_count),
    };
  }

  async setQuizResultEmail(id: string, email: string): Promise<void> {
    if (!this.quizResultFile(id)) {
      throw new Error('quiz_results email: the id is not a quiz result id.');
    }
    const row = await this.getQuizResult(id);
    if (!row) throw new Error('quiz_results email: no quiz result has that id.');
    await this.writeQuizResult({ ...row, email, updated_at: this.now().toISOString() });
  }

  // News

  /** Every story the public may read (isPublicNews), newest first. */
  private async publishedNews(): Promise<NewsItemWithOrg[]> {
    const { news } = await this.load();
    const now = this.now();
    return news.filter((item) => isPublicNews(item, now)).sort(compareNewsNewestFirst);
  }

  async listNews(params: ListNewsParams): Promise<Paged<NewsItemWithOrg>> {
    const p = normalizeNewsParams(params);
    const items = (await this.publishedNews()).filter(
      (item) =>
        (!p.category || item.category === p.category) &&
        (!p.coalitionOnly || item.source === 'coalition') &&
        (!p.cities ||
          (item.organization?.city_normalized != null &&
            p.cities.includes(item.organization.city_normalized))),
    );
    const start = (p.page - 1) * p.perPage;
    return {
      items: items.slice(start, start + p.perPage),
      total: items.length,
      page: p.page,
      perPage: p.perPage,
    };
  }

  async getNewsBySlug(slug: string): Promise<NewsItemWithOrg | null> {
    const wanted = slug.trim();
    if (!wanted) return null;
    const item = (await this.publishedNews()).find((entry) => entry.slug === wanted);
    return item && hasStoryPage(item) ? item : null;
  }

  async listLatestNews(limit: number): Promise<NewsItemWithOrg[]> {
    return (await this.publishedNews()).slice(0, Math.max(0, Math.floor(limit)));
  }

  async listNewsForOrganization(orgId: string, limit: number): Promise<NewsItemWithOrg[]> {
    return (await this.publishedNews())
      .filter((item) => item.org_id === orgId)
      .slice(0, Math.max(0, Math.floor(limit)));
  }

  // Policy Agenda

  private async readablePositions(options: PolicyReadOptions): Promise<PolicyPosition[]> {
    const { positions } = await this.load();
    const statuses = policyStatuses(options.includeDrafts);
    return positions
      .filter((position) => statuses.includes(position.status))
      .sort(
        (a, b) =>
          Date.parse(b.created_at) - Date.parse(a.created_at) || a.slug.localeCompare(b.slug),
      );
  }

  async listPolicyPositions(options: PolicyReadOptions = {}): Promise<PolicyPositionSummary[]> {
    const positions = await this.readablePositions(options);
    return Promise.all(
      positions.map(async (position) => ({
        ...position,
        signOnCount: await this.getSignOnCount(position.id),
      })),
    );
  }

  async getPolicyPosition(
    slug: string,
    options: PolicyReadOptions = {},
  ): Promise<PolicyPositionDetail | null> {
    const wanted = slug.trim();
    const position = (await this.readablePositions(options)).find((entry) => entry.slug === wanted);
    if (!position) return null;
    const { signOns } = await this.load();
    const signed = signOns
      .filter((signOn) => signOn.position_id === position.id)
      .sort(
        (a, b) =>
          Date.parse(a.signed_at) - Date.parse(b.signed_at) ||
          (a.organization?.name ?? '').localeCompare(b.organization?.name ?? ''),
      );
    return {
      ...position,
      signOnCount: signed.length,
      signedOrganizations: signed.flatMap((signOn) =>
        signOn.organization ? [signOn.organization] : [],
      ),
    };
  }

  async getSignOnCount(positionId: string): Promise<number> {
    const { signOns } = await this.load();
    return signOns.filter((signOn) => signOn.position_id === positionId).length;
  }

  // Settings and stats

  async getPublicSettings(keys: readonly string[]): Promise<PublicSettings> {
    const { settings } = await this.load();
    const result: PublicSettings = {};
    for (const key of keys) {
      if (isPublicSettingKey(key) && key in settings) result[key] = settings[key];
    }
    return result;
  }

  async getStats(): Promise<StatsData> {
    return statsFromSettings(await this.getPublicSettings(STATS_KEYS));
  }

  // Sitemap

  /**
   * The sitemap's three lists, in id order: every public organization, every public story with a
   * page of its own (publishedNews, then hasStoryPage, the rule getNewsBySlug applies) and every
   * published or adopted position.
   */
  async listSitemapRecords(): Promise<SitemapRecords> {
    const { organizations } = await this.load();
    const [stories, positions] = await Promise.all([
      this.publishedNews(),
      this.readablePositions({}),
    ]);
    return {
      organizations: inIdOrder(organizations.filter(isPublicOrganization)).flatMap(sitemapRecord),
      stories: inIdOrder(stories.filter(hasStoryPage)).flatMap(sitemapRecord),
      positions: inIdOrder(positions).flatMap(sitemapRecord),
    };
  }
}

import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { countLines } from '@/lib/admin/imports';
import { classifyOrganizationText } from '@/lib/match/classify-text';
import { emptyVector, type MatchVector } from '@/lib/match/types';
import { causeAreasFromNtee, seedVectorFromNtee } from '@/lib/match/vectors';
import type { TablesInsert } from '@/lib/supabase/types';
import {
  FILING_MIGRATION_FILE,
  MissingMigrationError,
  POSTCARD_FILE_NAME,
  RETURNS_DIR_NAME,
  runFilingEnrichment,
  SITE_CHECK_VERSION,
  SITE_CHECKS_FILE_NAME,
  type ClearableField,
  type FilingCandidate,
  type FilingPatch,
  type FilingStore,
  type RunFilingEnrichmentOptions,
} from './enrich';
import { EPOSTCARD_URL } from './epostcard';
import { filingIndexUrl } from './filing-index';
import type { PageFetcher, PageResponse } from './site-fetch';
import { buildZip, fakeFileServer, utf8 } from './zip-test-helpers';

vi.mock('server-only', () => ({}));

const NOW = new Date();
const THIS_YEAR = NOW.getUTCFullYear();
const DAY_MS = 24 * 60 * 60 * 1000;

const INDEX_HEADER =
  'RETURN_ID,FILING_TYPE,EIN,TAX_PERIOD,SUB_DATE,TAXPAYER_NAME,RETURN_TYPE,DLN,OBJECT_ID,XML_BATCH_ID';

const EIN = '123456789';
const SEED = seedVectorFromNtee('K31', 40_000);
const MISSION = 'Provide hot meals and emergency food to homeless families in Oxnard.';
const PROGRAM = 'Served groceries to seniors from a weekly pantry at the community center.';
const LABEL = `Form 990, tax year ${THIS_YEAR - 2}`;
const SITE = 'https://oxnardfood.org';
const DONATE = `${SITE}/donate`;

function organization(overrides: Partial<FilingCandidate> = {}): FilingCandidate {
  const ein = overrides.ein ?? EIN;
  return {
    id: `id-${ein}`,
    ein,
    name: 'Oxnard Food Bank',
    ntee_code: 'K31',
    revenue_amount: 40_000,
    claimed_by: null,
    founding_partner: false,
    mission: null,
    mission_source: null,
    description: null,
    description_source: null,
    website: null,
    website_source: null,
    donate_url: null,
    donate_url_source: null,
    match_vector: SEED,
    cause_areas: ['basic_needs'],
    vector_source: null,
    filing_removed: [],
    ...overrides,
  };
}

interface ReturnFixture {
  ein?: string;
  type?: '990' | '990EZ' | '990PF';
  taxYear?: number;
  mission?: string;
  programs?: string[];
  website?: string;
  /** The EIN the index lists it under, when that differs from the one inside the return. */
  indexEin?: string;
  /** Leave the file off the disk, and out of any batch. */
  missing?: boolean;
  /** The name inside the return, when it is not the Directory's. */
  filerName?: string;
  /** The "Final return" box is checked. */
  finalReturn?: boolean;
}

const OBJECT_IDS = new Map<string, string>();

function objectIdFor(ein: string): string {
  let id = OBJECT_IDS.get(ein);
  if (!id) {
    id = `20240001934930${String(OBJECT_IDS.size + 1).padStart(4, '0')}`;
    OBJECT_IDS.set(ein, id);
  }
  return id;
}

function returnXml(fixture: ReturnFixture): string {
  const {
    ein = EIN,
    type = '990',
    taxYear = THIS_YEAR - 2,
    mission = MISSION,
    programs = [PROGRAM],
    website = 'oxnardfood.org',
    filerName,
  } = fixture;
  const finalReturnBox = fixture.finalReturn ? '<FinalReturnInd>X</FinalReturnInd>' : '';
  const body =
    type === '990'
      ? `<WebsiteAddressTxt>${website}</WebsiteAddressTxt>
         <MissionDesc>${mission}</MissionDesc>
         ${programs[0] ? `<Desc>${programs[0]}</Desc>` : ''}`
      : type === '990EZ'
        ? `<WebsiteAddressTxt>${website}</WebsiteAddressTxt>
           <PrimaryExemptPurposeTxt>${mission}</PrimaryExemptPurposeTxt>
           ${programs
             .map(
               (program) =>
                 `<ProgramSrvcAccomplishmentGrp><DescriptionProgramSrvcAccomTxt>${program}</DescriptionProgramSrvcAccomTxt></ProgramSrvcAccomplishmentGrp>`,
             )
             .join('')}`
        : `<StatementsRegardingActyGrp><WebsiteAddressTxt>${website}</WebsiteAddressTxt></StatementsRegardingActyGrp>`;
  return `<?xml version="1.0" encoding="utf-8"?>
<Return xmlns="http://www.irs.gov/efile">
  <ReturnHeader>
    <TaxPeriodEndDt>${taxYear}-12-31</TaxPeriodEndDt>
    <ReturnTypeCd>${type}</ReturnTypeCd>
    <Filer><EIN>${ein}</EIN>${filerName ? `<BusinessName><BusinessNameLine1Txt>${filerName}</BusinessNameLine1Txt></BusinessName>` : ''}</Filer>
    <TaxYr>${taxYear}</TaxYr>
  </ReturnHeader>
  <ReturnData><IRS${type}>${finalReturnBox}${body}</IRS${type}></ReturnData>
</Return>`;
}

function indexRow(fixture: ReturnFixture): string {
  const ein = fixture.indexEin ?? fixture.ein ?? EIN;
  const period = `${fixture.taxYear ?? THIS_YEAR - 2}12`;
  return `1,EFILE,${ein},${period},2025-11-01,FILER NAME,${fixture.type ?? '990'},93493,${objectIdFor(ein)},${THIS_YEAR}_TEOS_XML_01A`;
}

function postcardLine(
  ein: string,
  taxYear: number,
  website: string,
  terminated: 'T' | 'F' = 'F',
): string {
  return `${ein}|${taxYear}|SOME GROUP|50000|${terminated}|${taxYear}-01-01|${taxYear}-12-31|${website}|AN OFFICER|`;
}

function htmlPage(url: string, body: string): PageResponse {
  return { status: 200, finalUrl: url, contentType: 'text/html', body };
}

/** The pages of a site that names the organization and has a working Donate link. */
function sitePages(
  origin: string,
  name: string,
  options: { donate?: boolean } = {},
): Record<string, PageResponse> {
  const link = options.donate === false ? '' : `<a href="/donate">Donate</a>`;
  const pages: Record<string, PageResponse> = {
    [`${origin}/`]: htmlPage(
      `${origin}/`,
      `<html><head><title>${name}</title></head><body><h1>${name}</h1><p>Welcome to ${name}, where neighbors help neighbors.</p>${link}</body></html>`,
    ),
  };
  if (options.donate !== false) {
    pages[`${origin}/donate`] = htmlPage(
      `${origin}/donate`,
      '<html><head><title>Donate</title></head><body><h1>Donate</h1><p>Make a donation today.</p></body></html>',
    );
  }
  return pages;
}

function fakePages(pages: Record<string, PageResponse | { error: string }>) {
  const calls: string[] = [];
  const fetchPage: PageFetcher = async (url) => {
    calls.push(url);
    const answer = pages[url];
    if (answer) return answer;
    if (url.endsWith('/robots.txt')) {
      return { status: 404, finalUrl: url, contentType: 'text/plain', body: '' };
    }
    return { error: 'Could not connect to the host' };
  };
  return { fetchPage, calls };
}

/** Lists what apply_filing_enrichment does when nothing has changed under the patch. */
function fieldsOf(patch: FilingPatch): string[] {
  const fields = ['mission', 'description', 'website', 'donate_url'].filter(
    (field) => patch[field as keyof FilingPatch] !== undefined,
  );
  return patch.match_vector ? [...fields, 'match_vector', 'cause_areas'] : fields;
}

class FakeFilingStore implements FilingStore {
  readonly applied: {
    id: string;
    patch: FilingPatch;
    expectedVector: unknown;
    expectedCauseAreas: readonly string[];
    clear: readonly ClearableField[];
  }[] = [];
  readonly logs: TablesInsert<'import_logs'>[] = [];
  preflights = 0;
  preflightError: Error | null = null;
  applyImpl: (id: string, patch: FilingPatch, clear: readonly ClearableField[]) => string[] = (
    _id,
    patch,
    clear,
  ) => [...fieldsOf(patch), ...clear.map((field) => `cleared:${field}`)];

  constructor(readonly rows: FilingCandidate[]) {}

  async assertMigrationApplied(): Promise<void> {
    this.preflights += 1;
    if (this.preflightError) throw this.preflightError;
  }

  async listCandidates({ limit }: { limit: number | null }): Promise<FilingCandidate[]> {
    return limit === null ? this.rows : this.rows.slice(0, limit);
  }

  async apply(
    id: string,
    patch: FilingPatch,
    expectedVector: unknown,
    expectedCauseAreas: readonly string[],
    clear: readonly ClearableField[],
  ): Promise<string[]> {
    this.applied.push({ id, patch, expectedVector, expectedCauseAreas, clear });
    return this.applyImpl(id, patch, clear);
  }

  async insertRunLog(row: TablesInsert<'import_logs'>): Promise<void> {
    this.logs.push(row);
  }
}

let cacheDir: string;

beforeEach(async () => {
  cacheDir = await mkdtemp(path.join(os.tmpdir(), 'filing-enrichment-'));
});

afterEach(async () => {
  await rm(cacheDir, { recursive: true, force: true });
});

interface WorldOptions {
  orgs: FilingCandidate[];
  returns?: ReturnFixture[];
  postcards?: string[];
  pages?: Record<string, PageResponse | { error: string }>;
  indexYears?: number[];
}

/** A database, the IRS and the web, none of them real. */
async function makeWorld(options: WorldOptions) {
  const { orgs, returns = [], postcards = [], pages = sitePages(SITE, orgs[0]!.name) } = options;
  const returnsDir = path.join(cacheDir, RETURNS_DIR_NAME);
  await mkdir(returnsDir, { recursive: true });
  for (const fixture of returns) {
    if (fixture.missing) continue;
    const id = objectIdFor(fixture.indexEin ?? fixture.ein ?? EIN);
    await writeFile(path.join(returnsDir, `${id}.xml`), returnXml(fixture));
  }

  const years = options.indexYears ?? [THIS_YEAR, THIS_YEAR - 1, THIS_YEAR - 2];
  const csv = [INDEX_HEADER, ...returns.map(indexRow)].join('\n');
  const files: Record<string, Uint8Array> = {
    [EPOSTCARD_URL]: buildZip([
      { name: POSTCARD_FILE_NAME, data: utf8(`${postcards.join('\n')}\n`) },
    ]),
  };
  years.forEach((year, index) => {
    files[filingIndexUrl(year)] = utf8(index === 0 ? csv : `${INDEX_HEADER}\n`);
  });

  const irs = fakeFileServer(files);
  const web = fakePages(pages);
  const store = new FakeFilingStore(orgs);
  const lines: string[] = [];
  const run = (overrides: Partial<RunFilingEnrichmentOptions> = {}) =>
    runFilingEnrichment({
      store,
      cacheDir,
      limit: null,
      dryRun: false,
      skipSites: false,
      refreshSites: false,
      log: (line) => lines.push(line),
      now: NOW,
      fetchImpl: irs.fetch,
      fetchPage: web.fetchPage,
      ...overrides,
    });
  return { store, irs, files, web, run, lines };
}

/** The one patch of a run over one organization. */
async function patchFor(options: WorldOptions): Promise<FilingPatch> {
  const world = await makeWorld(options);
  await world.run();
  expect(world.store.applied).toHaveLength(1);
  return world.store.applied[0]!.patch;
}

function batchRequests(requests: readonly string[]): string[] {
  return requests.filter((url) => /_TEOS_XML_/.test(url));
}

describe('runFilingEnrichment on one organization', () => {
  it('fills a blank organization from its return, its checked site and its filed text', async () => {
    const row = organization();
    const world = await makeWorld({ orgs: [row], returns: [{}] });
    const { counts, entries } = await world.run();

    expect(world.store.applied).toHaveLength(1);
    const { id, patch, expectedVector } = world.store.applied[0]!;
    expect(id).toBe(row.id);
    expect(expectedVector).toEqual(SEED);
    expect(patch).toMatchObject({
      filings_checked_at: NOW.toISOString(),
      mission: MISSION,
      mission_source: LABEL,
      description: expect.stringContaining('Programs reported to the IRS:'),
      description_source: LABEL,
      website: SITE,
      website_source: LABEL,
      donate_url: DONATE,
      donate_url_source: SITE,
      vector_source: 'filing_text',
    });
    expect(patch.cause_areas).toContain('basic_needs');
    expect(patch.match_vector?.['cause.basic_needs']).toBe(1);

    expect(counts).toMatchObject({
      examined: 1,
      with_filing: 1,
      missions: 1,
      descriptions: 1,
      websites: 1,
      donate_links: 1,
      vectors_changed: 1,
      skipped_claimed: 0,
      skipped_edited: 0,
      sites_rejected: 0,
      failed: 0,
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      ein: EIN,
      name: row.name,
      skipped: null,
      filing: { form: '990', taxPeriod: `${THIS_YEAR - 2}12` },
      site: { address: SITE, label: LABEL, fromCache: false, result: { status: 'ok' } },
      patch,
    });
  });

  it('writes only filings_checked_at for an organization with no filing and no website', async () => {
    const world = await makeWorld({ orgs: [organization()], pages: {} });
    const { counts } = await world.run();
    expect(world.store.applied[0]?.patch).toEqual({ filings_checked_at: NOW.toISOString() });
    expect(world.web.calls).toEqual([]);
    expect(counts.with_filing).toBe(0);
  });

  it('labels a Form 990-EZ, and takes no words from a Form 990-PF', async () => {
    const ez = await patchFor({
      orgs: [organization()],
      returns: [{ type: '990EZ' }],
    });
    expect(ez.mission_source).toBe(`Form 990-EZ, tax year ${THIS_YEAR - 2}`);
    await rm(cacheDir, { recursive: true, force: true });

    // The classifier can read this name on its own, against a seed it would change.
    const seed = seedVectorFromNtee('P20', 40_000);
    expect(
      classifyOrganizationText({ name: 'Oxnard Food Bank', mission: null, programs: [], seed }),
    ).not.toBeNull();
    const pf = await patchFor({
      orgs: [organization({ ntee_code: 'P20', match_vector: seed, cause_areas: [] })],
      returns: [{ type: '990PF' }],
    });
    expect(pf.mission).toBeUndefined();
    expect(pf.description).toBeUndefined();
    expect(pf.website_source).toBe(`Form 990-PF, tax year ${THIS_YEAR - 2}`);
    // A name alone is not filed text, so it does not change the vector.
    expect(pf.match_vector).toBeUndefined();
  });

  it('sends nothing without a filing year to credit', async () => {
    const world = await makeWorld({
      orgs: [organization()],
      returns: [{}],
    });
    const id = objectIdFor(EIN);
    await writeFile(
      path.join(cacheDir, RETURNS_DIR_NAME, `${id}.xml`),
      returnXml({}).replace(/<TaxYr>\d+<\/TaxYr>/, ''),
    );
    await world.run();
    const patch = world.store.applied[0]!.patch;
    expect(patch.mission).toBeUndefined();
    expect(patch.website).toBeUndefined();
  });

  it('counts a return filed under another EIN as a failure and writes nothing from it', async () => {
    const world = await makeWorld({
      orgs: [organization()],
      returns: [{ ein: '999999999', indexEin: EIN }],
    });
    const { counts, entries } = await world.run();
    expect(world.store.applied).toEqual([]);
    expect(counts.failed).toBe(1);
    expect(entries[0]?.skipped).toBe('failed');
    expect(entries[0]?.error).toContain('999999999');
  });
});

describe('claimed organizations', () => {
  it('skips a claimed organization before any network work', async () => {
    const claimed = organization({ ein: '111111111', claimed_by: 'member-1' });
    const open = organization({ ein: '222222222', name: 'Oxnard Food Bank' });
    const world = await makeWorld({
      orgs: [claimed, open],
      returns: [
        { ein: claimed.ein, missing: true, website: 'claimed-site.org' },
        { ein: open.ein },
      ],
    });
    const { counts, entries } = await world.run();

    expect(world.store.applied.map((call) => call.id)).toEqual([open.id]);
    expect(batchRequests(world.irs.requests)).toEqual([]);
    expect(world.web.calls.some((url) => url.includes('claimed-site'))).toBe(false);
    expect(counts.skipped_claimed).toBe(1);
    expect(counts.examined).toBe(2);
    expect(counts.failed).toBe(0);
    expect(entries.map((entry) => entry.skipped)).toEqual(['claimed', null]);
    expect(entries[0]?.patch).toBeNull();
  });

  it('asks the IRS for nothing when every organization is claimed', async () => {
    const world = await makeWorld({
      orgs: [organization({ claimed_by: 'member-1' })],
    });
    await world.run();
    expect(world.irs.requests).toEqual([]);
    expect(world.web.calls).toEqual([]);
  });
});

describe.each([
  ['mission', MISSION, LABEL],
  [
    'description',
    `Programs reported to the IRS:\n\n- Served groceries to seniors from a weekly pantry at the community center.`,
    LABEL,
  ],
  ['website', SITE, LABEL],
  ['donate_url', DONATE, SITE],
] as const)('the fill rule for %s', (field, value, source) => {
  const sourceField = `${field}_source` as const;
  const world = (overrides: Partial<FilingCandidate>) =>
    makeWorld({
      orgs: [organization(overrides)],
      returns: [{}],
      pages: {
        ...sitePages(SITE, 'Oxnard Food Bank'),
        ...sitePages('https://typed.example.org', 'Oxnard Food Bank', { donate: false }),
      },
    });

  it('writes over a blank', async () => {
    const run = await world({ [field]: null });
    await run.run();
    expect(run.store.applied[0]?.patch[field]).toBe(value);
    expect(run.store.applied[0]?.patch[sourceField]).toBe(source);
  });

  it('writes over a value that is only whitespace', async () => {
    const run = await world({ [field]: ' \n ' });
    await run.run();
    expect(run.store.applied[0]?.patch[field]).toBe(value);
  });

  it('refreshes a value the import wrote, and names the newer source', async () => {
    const run = await world({
      [field]: field === 'website' ? 'https://old.example.org' : 'An earlier value',
      [sourceField]: 'Form 990, tax year 2019',
    });
    await run.run();
    expect(run.store.applied[0]?.patch[field]).toBe(value);
    expect(run.store.applied[0]?.patch[sourceField]).toBe(source);
  });

  it('leaves a value someone typed, and counts it as edited', async () => {
    const typed = field === 'website' ? 'https://typed.example.org' : 'Typed by a person';
    const run = await world({ [field]: typed });
    const { counts, entries } = await run.run();
    expect(run.store.applied[0]?.patch[field]).toBeUndefined();
    expect(run.store.applied[0]?.patch[sourceField]).toBeUndefined();
    expect(counts.skipped_edited).toBe(1);
    expect(entries[0]?.keptAsEdited).toEqual([field]);
  });

  it('leaves a field a person removed blank, and counts it as edited', async () => {
    const run = await world({ [field]: null, filing_removed: [field] });
    const { counts, entries } = await run.run();
    expect(run.store.applied[0]?.patch[field]).toBeUndefined();
    expect(run.store.applied[0]?.patch[sourceField]).toBeUndefined();
    expect(counts.skipped_edited).toBe(1);
    expect(entries[0]?.keptAsEdited).toEqual([field]);
  });
});

describe('a field a person removed', () => {
  it('writes the other fields as usual', async () => {
    const patch = await patchFor({
      orgs: [organization({ filing_removed: ['donate_url'] })],
      returns: [{}],
    });
    expect(patch.mission).toBe(MISSION);
    expect(patch.website).toBe(SITE);
    expect(patch.donate_url).toBeUndefined();
  });

  it('does not check the filed site when the website is the removed field', async () => {
    const world = await makeWorld({
      orgs: [organization({ filing_removed: ['website'] })],
      returns: [{}],
    });
    await world.run();
    expect(world.web.calls).toEqual([]);
  });

  it('leaves the field out of keptAsEdited when there was nothing to offer for it', async () => {
    const world = await makeWorld({
      orgs: [organization({ filing_removed: ['donate_url'] })],
      returns: [{}],
      pages: sitePages(SITE, 'Oxnard Food Bank', { donate: false }),
    });
    const { entries } = await world.run();
    expect(entries[0]?.keptAsEdited).toEqual([]);
  });
});

describe('a re-run over unchanged filings', () => {
  it('sends only filings_checked_at when the values and their sources are the same', async () => {
    const first = await makeWorld({ orgs: [organization()], returns: [{}] });
    await first.run();
    const patch = first.store.applied[0]!.patch;
    const stored = organization({ ...patch, match_vector: patch.match_vector });

    const second = await makeWorld({ orgs: [stored], returns: [{}] });
    const { counts } = await second.run();
    expect(second.store.applied[0]?.patch).toEqual({ filings_checked_at: NOW.toISOString() });
    expect(counts).toMatchObject({
      missions: 0,
      descriptions: 0,
      websites: 0,
      donate_links: 0,
      vectors_changed: 0,
      skipped_edited: 0,
    });
  });

  it('sends the label alone changing when a newer filing says the same thing', async () => {
    const patch = await patchFor({
      orgs: [organization({ mission: MISSION, mission_source: 'Form 990, tax year 2019' })],
      returns: [{}],
    });
    expect(patch.mission).toBe(MISSION);
    expect(patch.mission_source).toBe(LABEL);
  });

  it('does not replace words from a newer filing with an older return', async () => {
    const newer = `Form 990, tax year ${THIS_YEAR - 1}`;
    const world = await makeWorld({
      orgs: [
        organization({
          mission: 'Newer words.',
          mission_source: newer,
          description: 'Newer programs.',
          description_source: newer,
        }),
      ],
      returns: [{}],
    });
    const { counts, entries } = await world.run();
    const patch = world.store.applied[0]!.patch;
    expect(patch.mission).toBeUndefined();
    expect(patch.mission_source).toBeUndefined();
    expect(patch.description).toBeUndefined();
    // The stored words are still the import's own, so nothing was kept from a person.
    expect(counts.skipped_edited).toBe(0);
    expect(entries[0]?.keptAsEdited).toEqual([]);
  });

  it('keeps a website from a newer filing, and scans it instead of the older address', async () => {
    const stored = 'https://stored.example.org';
    const newer = `Form 990-N, tax year ${THIS_YEAR - 1}`;
    const world = await makeWorld({
      orgs: [organization({ website: stored, website_source: newer })],
      returns: [{ website: 'oxnardfood.org' }],
      pages: sitePages(stored, 'Oxnard Food Bank'),
    });
    await world.run();
    const patch = world.store.applied[0]!.patch;
    expect(world.web.calls.some((url) => url.includes('oxnardfood.org'))).toBe(false);
    expect(patch.website).toBeUndefined();
    expect(patch.website_source).toBeUndefined();
    expect(patch.donate_url).toBe(`${stored}/donate`);
  });
});

describe('the vector fill rule', () => {
  const edited = { ...emptyVector(), 'cause.arts_culture': 1 } as MatchVector;

  it('writes over a stored NTEE seed, which includes passing the seed as the expected vector', async () => {
    const world = await makeWorld({ orgs: [organization()], returns: [{}] });
    await world.run();
    expect(world.store.applied[0]?.patch.match_vector).toBeDefined();
    expect(world.store.applied[0]?.expectedVector).toEqual(SEED);
  });

  it('rewrites a vector the import set, even though it is no longer the seed', async () => {
    const patch = await patchFor({
      orgs: [organization({ match_vector: edited, vector_source: 'filing_text' })],
      returns: [{}],
    });
    expect(patch.match_vector).toBeDefined();
    expect(patch.vector_source).toBe('filing_text');
  });

  it('keeps a vector someone edited, and counts it', async () => {
    const world = await makeWorld({
      orgs: [organization({ match_vector: edited })],
      returns: [{}],
    });
    const { counts, entries } = await world.run();
    const patch = world.store.applied[0]!.patch;
    expect(patch.match_vector).toBeUndefined();
    expect(patch.cause_areas).toBeUndefined();
    expect(patch.vector_source).toBeUndefined();
    expect(counts.skipped_edited).toBe(1);
    expect(counts.vectors_changed).toBe(0);
    expect(entries[0]?.keptAsEdited).toEqual(['match_vector']);
  });

  it('keeps cause areas someone picked while the vector is still the seed', async () => {
    const world = await makeWorld({
      orgs: [organization({ cause_areas: ['basic_needs', 'animals'] })],
      returns: [{}],
    });
    const { counts, entries } = await world.run();
    const patch = world.store.applied[0]!.patch;
    expect(patch.match_vector).toBeUndefined();
    expect(patch.cause_areas).toBeUndefined();
    expect(patch.vector_source).toBeUndefined();
    expect(counts.skipped_edited).toBe(1);
    expect(entries[0]?.keptAsEdited).toEqual(['match_vector']);
  });

  it('reads the seed causes in another order as untouched', async () => {
    const seed = seedVectorFromNtee('B20', 40_000);
    expect(causeAreasFromNtee('B20')).toEqual(['education', 'youth']);
    const world = await makeWorld({
      orgs: [
        organization({
          ntee_code: 'B20',
          match_vector: seed,
          cause_areas: ['youth', 'education'],
        }),
      ],
      returns: [
        {
          mission:
            'Provide free meals, food boxes and emergency groceries to homeless families in Oxnard.',
        },
      ],
    });
    const { entries } = await world.run();
    expect(world.store.applied[0]?.patch.match_vector).toBeDefined();
    expect(entries[0]?.keptAsEdited).toEqual([]);
  });

  it('passes the causes it read, for the database to compare under the lock', async () => {
    const world = await makeWorld({ orgs: [organization()], returns: [{}] });
    await world.run();
    expect(world.store.applied[0]?.expectedCauseAreas).toEqual(['basic_needs']);
  });

  it("rewrites the import's own vector whatever its causes are now", async () => {
    const patch = await patchFor({
      orgs: [
        organization({
          match_vector: edited,
          cause_areas: ['arts_culture'],
          vector_source: 'filing_text',
        }),
      ],
      returns: [{}],
    });
    expect(patch.cause_areas).toContain('basic_needs');
  });

  it('sends nothing when the stored causes differ only in order', async () => {
    const mission =
      'Provide hot meals to homeless families and free medical care at a health clinic in Oxnard.';
    const first = await makeWorld({ orgs: [organization()], returns: [{ mission }] });
    await first.run();
    const { match_vector, cause_areas, vector_source } = first.store.applied[0]!.patch;
    expect(cause_areas!.length).toBeGreaterThan(1);

    const stored = organization({
      match_vector,
      cause_areas: [...cause_areas!].reverse(),
      vector_source,
    });
    const second = await makeWorld({ orgs: [stored], returns: [{ mission }] });
    const { counts } = await second.run();
    expect(second.store.applied[0]?.patch.match_vector).toBeUndefined();
    expect(counts.vectors_changed).toBe(0);
  });

  it('never writes a founding partner vector, even one still at the seed', async () => {
    const world = await makeWorld({
      orgs: [organization({ founding_partner: true })],
      returns: [{}],
    });
    const { counts } = await world.run();
    const patch = world.store.applied[0]!.patch;
    expect(patch.match_vector).toBeUndefined();
    expect(patch.mission).toBe(MISSION);
    expect(counts.founding_partner_vectors_kept).toBe(1);
    expect(counts.vectors_changed).toBe(0);
    expect(counts.skipped_edited).toBe(0);
  });

  it('keeps the seed when the text says too little to read', async () => {
    const patch = await patchFor({
      orgs: [organization({ name: 'Acme Holdings', ntee_code: 'K31' })],
      returns: [{ mission: 'As stated in the bylaws of the corporation.', programs: [] }],
      pages: {},
    });
    expect(patch.match_vector).toBeUndefined();
  });

  it('keeps a stored size the revenue alone would not give', async () => {
    const seededWithFilingCode = seedVectorFromNtee('K31', null, '02');
    const patch = await patchFor({
      orgs: [organization({ revenue_amount: null, match_vector: seededWithFilingCode })],
      returns: [{}],
    });
    expect(seedVectorFromNtee('K31', null)['size.small']).not.toBe(
      seededWithFilingCode['size.small'],
    );
    expect(patch.match_vector?.['size.small']).toBe(seededWithFilingCode['size.small']);
  });
});

describe('websites and Donate links', () => {
  it('accepts a site that names the filer when the Directory carries the national body', async () => {
    const national = organization({ name: 'Rotary International' });
    const world = await makeWorld({
      orgs: [national],
      returns: [{ filerName: 'ROTARY CLUB OF MOORPARK' }],
      pages: sitePages(SITE, 'Rotary Club of Moorpark'),
    });
    await world.run();
    expect(world.store.applied[0]!.patch.website).toBe(SITE);
  });

  it('does not let a name two Directory rows share pass at the top of the page', async () => {
    const shared = 'Museum of Ventura County';
    const orgs = [
      organization({ name: shared }),
      organization({ id: 'second', ein: '987654321', name: shared }),
    ];
    const world = await makeWorld({ orgs, returns: [{}], pages: sitePages(SITE, shared) });
    const { counts } = await world.run();
    expect(counts.websites).toBe(0);
    expect(counts.site_rejections.name_missing).toBe(1);
  });

  it('leaves the website blank when the site is rejected, and says why', async () => {
    const world = await makeWorld({
      orgs: [organization()],
      returns: [{}],
      pages: sitePages(SITE, 'Santa Barbara Kennel Club'),
    });
    const { counts, entries } = await world.run();
    const patch = world.store.applied[0]!.patch;
    expect(patch.website).toBeUndefined();
    expect(patch.website_source).toBeUndefined();
    expect(patch.donate_url).toBeUndefined();
    expect(patch.mission).toBe(MISSION);
    expect(counts.websites).toBe(0);
    expect(counts.sites_rejected).toBe(1);
    expect(counts.site_rejections.name_missing).toBe(1);
    expect(entries[0]?.site?.result).toEqual({ status: 'rejected', reason: 'name_missing' });
  });

  it('scans a typed website for a Donate link and leaves the website alone', async () => {
    const typed = 'https://www.typed.example.org';
    const world = await makeWorld({
      orgs: [organization({ website: typed })],
      returns: [{}],
      pages: sitePages(typed, 'Oxnard Food Bank'),
    });
    const { counts, entries } = await world.run();
    const patch = world.store.applied[0]!.patch;
    expect(entries[0]?.site?.label).toBeNull();
    expect(world.web.calls).toContain(`${typed}/`);
    expect(world.web.calls.some((url) => url.includes('oxnardfood.org'))).toBe(false);
    expect(patch.website).toBeUndefined();
    expect(patch.website_source).toBeUndefined();
    expect(patch.donate_url).toBe(`${typed}/donate`);
    expect(patch.donate_url_source).toBe(typed);
    expect(counts.donate_links).toBe(1);
    expect(counts.websites).toBe(0);
  });

  it('scans a typed website even for an organization with no filing', async () => {
    const typed = 'https://typed.example.org';
    const patch = await patchFor({
      orgs: [organization({ website: typed })],
      pages: sitePages(typed, 'Oxnard Food Bank'),
    });
    expect(patch.donate_url).toBe(`${typed}/donate`);
  });

  it('does not crawl when nothing a crawl found could be written', async () => {
    const world = await makeWorld({
      orgs: [
        organization({
          website: 'https://typed.example.org',
          donate_url: 'https://typed.example.org/give',
        }),
      ],
      returns: [{}],
    });
    await world.run();
    expect(world.web.calls).toEqual([]);
  });

  it('scans the website the import wrote before when the filing names none now', async () => {
    const stored = 'https://stored.example.org';
    const patch = await patchFor({
      orgs: [organization({ website: stored, website_source: 'Form 990, tax year 2020' })],
      returns: [{ website: 'N/A' }],
      pages: sitePages(stored, 'Oxnard Food Bank'),
    });
    expect(patch.website).toBeUndefined();
    expect(patch.donate_url).toBe(`${stored}/donate`);
  });

  it('takes the postcard website when the return gives none, and credits the postcard', async () => {
    const patch = await patchFor({
      orgs: [organization()],
      returns: [{ website: 'N/A' }],
      postcards: [postcardLine(EIN, THIS_YEAR - 1, 'oxnardfood.org')],
    });
    expect(patch.website).toBe(SITE);
    expect(patch.website_source).toBe(`Form 990-N, tax year ${THIS_YEAR - 1}`);
    expect(patch.mission_source).toBe(LABEL);
  });

  it('prefers the return website over a postcard from the same tax year', async () => {
    const world = await makeWorld({
      orgs: [organization()],
      returns: [{}],
      postcards: [postcardLine(EIN, THIS_YEAR - 2, 'postcard.example.org')],
    });
    await world.run();
    expect(world.web.calls.some((url) => url.includes('postcard'))).toBe(false);
    expect(world.store.applied[0]?.patch.website_source).toBe(LABEL);
  });

  it('prefers the return website over an older postcard', async () => {
    const world = await makeWorld({
      orgs: [organization()],
      returns: [{}],
      postcards: [postcardLine(EIN, THIS_YEAR - 3, 'postcard.example.org')],
    });
    await world.run();
    expect(world.web.calls.some((url) => url.includes('postcard'))).toBe(false);
    expect(world.store.applied[0]?.patch.website_source).toBe(LABEL);
  });

  it('takes the website from a postcard newer than the return', async () => {
    const world = await makeWorld({
      orgs: [organization()],
      returns: [{ website: 'older.example.org' }],
      postcards: [postcardLine(EIN, THIS_YEAR - 1, 'oxnardfood.org')],
    });
    await world.run();
    const patch = world.store.applied[0]!.patch;
    expect(world.web.calls.some((url) => url.includes('older.example.org'))).toBe(false);
    expect(patch.website).toBe(SITE);
    expect(patch.website_source).toBe(`Form 990-N, tax year ${THIS_YEAR - 1}`);
    expect(patch.mission_source).toBe(LABEL);
  });

  it('falls back to the older return when the newer postcard gives no usable website', async () => {
    const patch = await patchFor({
      orgs: [organization()],
      returns: [{}],
      postcards: [postcardLine(EIN, THIS_YEAR - 1, 'N/A')],
    });
    expect(patch.website).toBe(SITE);
    expect(patch.website_source).toBe(LABEL);
  });

  it('takes a postcard three years behind the newest filing, and not one four behind', async () => {
    const three = await patchFor({
      orgs: [organization()],
      returns: [{ website: 'N/A' }],
      postcards: [postcardLine(EIN, THIS_YEAR - 5, 'oxnardfood.org')],
    });
    expect(three.website_source).toBe(`Form 990-N, tax year ${THIS_YEAR - 5}`);
    await rm(cacheDir, { recursive: true, force: true });

    const world = await makeWorld({
      orgs: [organization()],
      returns: [{ website: 'N/A' }],
      postcards: [postcardLine(EIN, THIS_YEAR - 6, 'oxnardfood.org')],
    });
    await world.run();
    expect(world.web.calls).toEqual([]);
    expect(world.store.applied[0]?.patch.website).toBeUndefined();
  });

  it('gives a postcard-only organization a website and no words', async () => {
    const world = await makeWorld({
      orgs: [organization()],
      postcards: [postcardLine(EIN, THIS_YEAR - 1, 'oxnardfood.org')],
    });
    const { counts } = await world.run();
    const patch = world.store.applied[0]!.patch;
    expect(counts.with_filing).toBe(1);
    expect(patch.website).toBe(SITE);
    expect(patch.mission).toBeUndefined();
    expect(patch.match_vector).toBeUndefined();
  });

  it('takes no website from a terminated postcard', async () => {
    const world = await makeWorld({
      orgs: [organization()],
      postcards: [postcardLine(EIN, THIS_YEAR - 1, 'oxnardfood.org', 'T')],
    });
    await world.run();
    expect(world.web.calls).toEqual([]);
    expect(world.store.applied[0]?.patch.website).toBeUndefined();
  });

  describe('for an organization that has wound up', () => {
    const typed = 'https://typed.example.org';

    it('checks no site when the newest filing is a terminated postcard', async () => {
      const world = await makeWorld({
        orgs: [organization({ website: typed })],
        returns: [{}],
        postcards: [postcardLine(EIN, THIS_YEAR - 1, '', 'T')],
        pages: sitePages(typed, 'Oxnard Food Bank'),
      });
      const { entries } = await world.run();
      const patch = world.store.applied[0]!.patch;
      expect(world.web.calls).toEqual([]);
      expect(patch.website).toBeUndefined();
      expect(patch.donate_url).toBeUndefined();
      expect(patch.mission).toBe(MISSION);
      expect(entries[0]?.dissolved).toBe(true);
      expect(entries[0]?.keptAsEdited).toEqual([]);
    });

    it('checks no site when the newest filing is a final return', async () => {
      const world = await makeWorld({
        orgs: [organization({ website: typed })],
        returns: [{ finalReturn: true }],
        postcards: [postcardLine(EIN, THIS_YEAR - 4, 'oxnardfood.org')],
        pages: sitePages(typed, 'Oxnard Food Bank'),
      });
      const { entries } = await world.run();
      expect(world.web.calls).toEqual([]);
      expect(world.store.applied[0]?.patch.donate_url).toBeUndefined();
      expect(entries[0]?.dissolved).toBe(true);
    });

    it('reads a terminated postcard from the same year as the return the same way', async () => {
      const world = await makeWorld({
        orgs: [organization()],
        returns: [{}],
        postcards: [postcardLine(EIN, THIS_YEAR - 2, '', 'T')],
      });
      await world.run();
      expect(world.web.calls).toEqual([]);
    });

    it('is not fooled by an older final return with a newer postcard after it', async () => {
      const world = await makeWorld({
        orgs: [organization()],
        returns: [{ finalReturn: true, website: 'N/A' }],
        postcards: [postcardLine(EIN, THIS_YEAR - 1, 'oxnardfood.org')],
      });
      const { entries } = await world.run();
      expect(world.store.applied[0]?.patch.website).toBe(SITE);
      expect(entries[0]?.dissolved).toBe(false);
    });

    it('is not fooled by an older terminated postcard with a newer return after it', async () => {
      const world = await makeWorld({
        orgs: [organization()],
        returns: [{}],
        postcards: [postcardLine(EIN, THIS_YEAR - 3, '', 'T')],
      });
      const { entries } = await world.run();
      expect(world.store.applied[0]?.patch.website).toBe(SITE);
      expect(entries[0]?.dissolved).toBe(false);
    });

    it('takes no website from an older postcard marked terminated', async () => {
      const world = await makeWorld({
        orgs: [organization()],
        returns: [{ website: 'N/A' }],
        postcards: [postcardLine(EIN, THIS_YEAR - 3, 'oxnardfood.org', 'T')],
      });
      await world.run();
      expect(world.web.calls).toEqual([]);
      expect(world.store.applied[0]?.patch.website).toBeUndefined();
    });
  });

  it('writes no website or Donate link on --skip-sites, and fetches no page', async () => {
    const world = await makeWorld({ orgs: [organization()], returns: [{}] });
    const { counts } = await world.run({ skipSites: true });
    const patch = world.store.applied[0]!.patch;
    expect(world.web.calls).toEqual([]);
    expect(patch.website).toBeUndefined();
    expect(patch.donate_url).toBeUndefined();
    expect(patch.mission).toBe(MISSION);
    expect(counts.sites_rejected).toBe(0);
    await expect(readFile(path.join(cacheDir, SITE_CHECKS_FILE_NAME))).rejects.toThrow();
    expect(world.lines).toContain('Websites: not checked');
  });
});

describe('taking back what the import wrote', () => {
  const OLD_LABEL = `Form 990, tax year ${THIS_YEAR - 2}`;
  const imported = {
    website: SITE,
    website_source: OLD_LABEL,
    donate_url: DONATE,
    donate_url_source: SITE,
  };
  const FOR_SALE =
    '<html><head><title>This domain is for sale</title></head><body>Buy this domain</body></html>';
  const OTHER_ORG =
    '<html><head><title>Paws United</title></head><body><h1>Paws United</h1></body></html>';

  function page(status: number, body = '<html><body>Not here</body></html>'): PageResponse {
    return { status, finalUrl: `${SITE}/`, contentType: 'text/html', body };
  }

  const answers: [string, Record<string, PageResponse | { error: string }>][] = [
    ['parked', { [`${SITE}/`]: htmlPage(`${SITE}/`, FOR_SALE) }],
    ['name missing', { [`${SITE}/`]: htmlPage(`${SITE}/`, OTHER_ORG) }],
  ];

  it.each(answers)(
    'clears the website and the Donate link when the site is %s',
    async (_, pages) => {
      const world = await makeWorld({ orgs: [organization(imported)], returns: [{}], pages });
      const { counts, entries } = await world.run();
      expect(world.store.applied[0]?.clear).toEqual(['website', 'donate_url']);
      expect(counts.websites_retracted).toBe(1);
      expect(counts.donate_links_retracted).toBe(1);
      expect(entries[0]?.clear).toEqual(['website', 'donate_url']);
      expect(entries[0]?.written).toEqual(
        expect.arrayContaining(['cleared:website', 'cleared:donate_url']),
      );
    },
  );

  const robots: PageResponse = {
    status: 200,
    finalUrl: `${SITE}/robots.txt`,
    contentType: 'text/plain',
    body: 'User-agent: *\nDisallow: /',
  };
  const donateOnly: [string, Record<string, PageResponse | { error: string }>][] = [
    ['a robots.txt that says no', { [`${SITE}/robots.txt`]: robots }],
    ['a page that is not HTML', { [`${SITE}/`]: { ...page(200), contentType: 'application/pdf' } }],
    ['an HTTP 404', { [`${SITE}/`]: page(404) }],
    ['an HTTP 410', { [`${SITE}/`]: page(410) }],
  ];

  it.each(donateOnly)('clears only the Donate link on %s', async (_, pages) => {
    const world = await makeWorld({ orgs: [organization(imported)], returns: [{}], pages });
    const { counts } = await world.run();
    expect(world.store.applied[0]?.clear).toEqual(['donate_url']);
    expect(counts.websites_retracted).toBe(0);
    expect(counts.donate_links_retracted).toBe(1);
  });

  it('clears the Donate link when a typed website cannot be read as an address', async () => {
    const world = await makeWorld({
      orgs: [
        organization({
          website: 'our site is coming soon',
          donate_url: DONATE,
          donate_url_source: SITE,
        }),
      ],
      pages: {},
    });
    const { entries } = await world.run();
    expect(entries[0]?.site?.result).toMatchObject({ status: 'rejected', reason: 'invalid_url' });
    expect(world.store.applied[0]?.clear).toEqual(['donate_url']);
  });

  const temporary: [string, Record<string, PageResponse | { error: string }>][] = [
    ['does not answer', {}],
    ['answers HTTP 500', { [`${SITE}/`]: page(500) }],
    ['answers HTTP 503', { [`${SITE}/`]: page(503) }],
    ['answers HTTP 403', { [`${SITE}/`]: page(403) }],
    ['answers HTTP 429', { [`${SITE}/`]: page(429) }],
    [
      'answers HTTP 503 for robots.txt',
      { [`${SITE}/robots.txt`]: { ...page(503), finalUrl: `${SITE}/robots.txt` } },
    ],
  ];

  it.each(temporary)('keeps both when the site %s', async (_, pages) => {
    const world = await makeWorld({ orgs: [organization(imported)], returns: [{}], pages });
    const { counts } = await world.run();
    const call = world.store.applied[0]!;
    expect(call.clear).toEqual([]);
    expect(call.patch.website).toBeUndefined();
    expect(call.patch.donate_url).toBeUndefined();
    expect(counts.websites_retracted).toBe(0);
    expect(counts.donate_links_retracted).toBe(0);
  });

  it('takes back what it wrote for an organization that has since dissolved', async () => {
    const world = await makeWorld({
      orgs: [organization(imported)],
      returns: [{ finalReturn: true }],
    });
    const { counts } = await world.run();
    expect(world.store.applied[0]?.clear).toEqual(['website', 'donate_url']);
    expect(counts.websites_retracted).toBe(1);
    expect(counts.donate_links_retracted).toBe(1);
  });

  it('clears the Donate link and keeps the website when the check passes with no link', async () => {
    const world = await makeWorld({
      orgs: [organization(imported)],
      returns: [{}],
      pages: sitePages(SITE, 'Oxnard Food Bank', { donate: false }),
    });
    await world.run();
    const call = world.store.applied[0]!;
    expect(call.clear).toEqual(['donate_url']);
    expect(call.patch.website).toBeUndefined();
  });

  it('keeps the Donate link when the check finds the same one again', async () => {
    const world = await makeWorld({ orgs: [organization(imported)], returns: [{}] });
    const { counts } = await world.run();
    expect(world.store.applied[0]?.clear).toEqual([]);
    expect(counts.donate_links_retracted).toBe(0);
  });

  it('clears the Donate link of every organization on a site that names more than one', async () => {
    const shared = 'Oxnard Food Bank and Oxnard Food Pantry';
    const first = organization({ ...imported, ein: '111111111', name: 'Oxnard Food Bank' });
    const second = organization({
      ...imported,
      id: 'second-id',
      ein: '222222222',
      name: 'Oxnard Food Pantry',
    });
    const world = await makeWorld({
      orgs: [first, second],
      returns: [{ ein: first.ein }, { ein: second.ein }],
      pages: sitePages(SITE, shared),
    });
    await world.run();
    for (const call of world.store.applied) {
      expect(call.clear).toEqual(['donate_url']);
      expect(call.patch.donate_url).toBeUndefined();
    }
  });

  it('clears the old Donate link when a newer filing names a new site with none', async () => {
    const NEW = 'https://newsite.example.org';
    const world = await makeWorld({
      orgs: [organization({ ...imported, website_source: `Form 990, tax year ${THIS_YEAR - 3}` })],
      returns: [{ website: 'newsite.example.org' }],
      pages: sitePages(NEW, 'Oxnard Food Bank', { donate: false }),
    });
    await world.run();
    const call = world.store.applied[0]!;
    expect(call.patch.website).toBe(NEW);
    expect(call.clear).toEqual(['donate_url']);
  });

  it('replaces the old Donate link when the new site has its own', async () => {
    const NEW = 'https://newsite.example.org';
    const world = await makeWorld({
      orgs: [organization({ ...imported, website_source: `Form 990, tax year ${THIS_YEAR - 3}` })],
      returns: [{ website: 'newsite.example.org' }],
      pages: sitePages(NEW, 'Oxnard Food Bank'),
    });
    await world.run();
    const call = world.store.applied[0]!;
    expect(call.patch.donate_url).toBe(`${NEW}/donate`);
    expect(call.clear).toEqual([]);
  });

  it('leaves the stored site alone when a new address in a newer filing fails', async () => {
    const NEW = 'https://newsite.example.org';
    const world = await makeWorld({
      orgs: [organization({ ...imported, website_source: `Form 990, tax year ${THIS_YEAR - 3}` })],
      returns: [{ website: 'newsite.example.org' }],
      pages: { [`${NEW}/`]: htmlPage(`${NEW}/`, FOR_SALE) },
    });
    await world.run();
    const call = world.store.applied[0]!;
    expect(call.clear).toEqual([]);
    expect(call.patch.website).toBeUndefined();
  });

  it('counts a newer filing that names the same site as that site', async () => {
    const WWW = 'https://www.oxnardfood.org';
    const world = await makeWorld({
      orgs: [organization({ ...imported, website_source: `Form 990, tax year ${THIS_YEAR - 3}` })],
      returns: [{ website: 'www.oxnardfood.org' }],
      pages: { [`${WWW}/`]: htmlPage(`${WWW}/`, FOR_SALE) },
    });
    await world.run();
    expect(world.store.applied[0]?.clear).toEqual(['website', 'donate_url']);
  });

  it('counts a filed address that forwards to the stored site as that site', async () => {
    const FILED = 'https://old-name.example.org';
    const world = await makeWorld({
      orgs: [organization(imported)],
      returns: [{ website: 'old-name.example.org' }],
      pages: { [`${FILED}/`]: htmlPage(`${FILED}/`, FOR_SALE) },
    });
    await world.run();
    expect(world.store.applied[0]?.clear).toEqual(['website', 'donate_url']);
  });

  it('clears a Donate link found on a site someone has since replaced', async () => {
    const typed = 'https://typed.example.org';
    const world = await makeWorld({
      orgs: [organization({ ...imported, website: typed, website_source: null })],
      returns: [{}],
      pages: sitePages(typed, 'Oxnard Food Bank', { donate: false }),
    });
    await world.run();
    expect(world.store.applied[0]?.clear).toEqual(['donate_url']);
  });

  it('never clears a typed website or a typed Donate link', async () => {
    const typed = 'https://typed.example.org';
    const world = await makeWorld({
      orgs: [organization({ website: typed, donate_url: 'https://typed.example.org/give' })],
      returns: [{}],
      pages: { [`${typed}/`]: htmlPage(`${typed}/`, FOR_SALE) },
    });
    await world.run();
    expect(world.store.applied[0]?.clear).toEqual([]);
  });

  it('takes back an imported website beside a typed Donate link, and keeps the link', async () => {
    const world = await makeWorld({
      orgs: [
        organization({
          ...imported,
          donate_url: 'https://typed.example.org/give',
          donate_url_source: null,
        }),
      ],
      returns: [{ website: 'N/A' }],
      pages: { [`${SITE}/`]: htmlPage(`${SITE}/`, FOR_SALE) },
    });
    await world.run();
    expect(world.store.applied[0]?.clear).toEqual(['website']);
  });

  it('takes a typed website past its check to clear an imported Donate link', async () => {
    const typed = 'https://typed.example.org';
    const world = await makeWorld({
      orgs: [organization({ ...imported, website: typed, website_source: null })],
      returns: [{}],
      pages: { [`${typed}/`]: htmlPage(`${typed}/`, FOR_SALE) },
    });
    await world.run();
    expect(world.store.applied[0]?.clear).toEqual(['donate_url']);
  });

  it('never takes anything back from a founding partner', async () => {
    const world = await makeWorld({
      orgs: [organization({ ...imported, founding_partner: true })],
      returns: [{}],
      pages: { [`${SITE}/`]: htmlPage(`${SITE}/`, FOR_SALE) },
    });
    await world.run();
    expect(world.store.applied[0]?.clear).toEqual([]);
  });

  it('asks nothing of the database to clear on --skip-sites', async () => {
    const world = await makeWorld({ orgs: [organization(imported)], returns: [{}] });
    const { counts } = await world.run({ skipSites: true });
    expect(world.store.applied[0]?.clear).toEqual([]);
    expect(world.lines).toContain('Websites taken back: not checked');
    expect(world.lines).toContain('Donate links taken back: not checked');
    expect(counts.websites_retracted).toBe(0);
  });

  it('reports on a dry run what a real run would take back, and sends nothing', async () => {
    const world = await makeWorld({
      orgs: [organization(imported)],
      returns: [{}],
      pages: { [`${SITE}/`]: htmlPage(`${SITE}/`, FOR_SALE) },
    });
    const { counts, entries } = await world.run({ dryRun: true });
    expect(world.store.applied).toEqual([]);
    expect(counts.websites_retracted).toBe(1);
    expect(counts.donate_links_retracted).toBe(1);
    expect(entries[0]?.written).toEqual(
      expect.arrayContaining(['cleared:website', 'cleared:donate_url']),
    );
    expect(world.lines).toContain('Websites taken back: 1');
    expect(world.lines).toContain('Donate links taken back: 1');
  });

  it('counts only what the database says it took back, and reports the rest as edited', async () => {
    const world = await makeWorld({
      orgs: [organization(imported)],
      returns: [{}],
      pages: { [`${SITE}/`]: htmlPage(`${SITE}/`, FOR_SALE) },
    });
    world.store.applyImpl = (_id, patch) => [...fieldsOf(patch), 'cleared:website'];
    const { counts, entries } = await world.run();
    expect(counts.websites_retracted).toBe(1);
    expect(counts.donate_links_retracted).toBe(0);
    expect(counts.skipped_edited).toBe(1);
    expect(entries[0]?.keptAsEdited).toEqual(['donate_url']);
  });

  it('says what it took back in the run note', async () => {
    const world = await makeWorld({
      orgs: [organization(imported)],
      returns: [{}],
      pages: { [`${SITE}/`]: htmlPage(`${SITE}/`, FOR_SALE) },
    });
    await world.run();
    expect(world.store.logs[0]?.note).toContain('Taken back: websites 1, Donate links 1.');
    expect(world.store.logs[0]?.counts).toMatchObject({
      websites_retracted: 1,
      donate_links_retracted: 1,
    });
  });
});

describe('remembered site checks', () => {
  const orgs = () => [organization()];

  it('does not crawl again on a real run after a dry run', async () => {
    const world = await makeWorld({ orgs: orgs(), returns: [{}] });
    await world.run({ dryRun: true });
    const crawled = world.web.calls.length;
    expect(crawled).toBeGreaterThan(0);

    const { entries } = await world.run();
    expect(world.web.calls).toHaveLength(crawled);
    expect(entries[0]?.site?.fromCache).toBe(true);
    expect(world.store.applied[0]?.patch.website).toBe(SITE);
    expect(world.store.applied[0]?.patch.donate_url).toBe(DONATE);
  });

  it('remembers a rejection that will still be true next time', async () => {
    const pages = {
      [`${SITE}/`]: htmlPage(
        `${SITE}/`,
        '<html><body><p>Somebody else entirely.</p></body></html>',
      ),
    };
    const world = await makeWorld({ orgs: orgs(), returns: [{}], pages });
    const first = await world.run();
    const crawled = world.web.calls.length;
    const second = await world.run();
    expect(world.web.calls).toHaveLength(crawled);
    expect(first.counts.site_rejections.name_missing).toBe(1);
    expect(second.counts.site_rejections.name_missing).toBe(1);
  });

  it('asks a site that did not answer again on the next run', async () => {
    const world = await makeWorld({ orgs: orgs(), returns: [{}], pages: {} });
    const first = await world.run();
    const crawled = world.web.calls.length;
    expect(crawled).toBeGreaterThan(0);
    const { entries } = await world.run();
    expect(world.web.calls.length).toBe(crawled * 2);
    expect(entries[0]?.site?.fromCache).toBe(false);
    expect(first.counts.site_rejections.unreachable).toBe(1);
  });

  it.each([500, 502, 503, 520, 429])('asks a site that answered HTTP %i again', async (status) => {
    const answer = { status, finalUrl: `${SITE}/`, contentType: 'text/html', body: 'busy' };
    const world = await makeWorld({
      orgs: orgs(),
      returns: [{}],
      pages: { [`${SITE}/`]: answer },
    });
    const first = await world.run();
    expect(first.entries[0]?.site?.result).toMatchObject({
      status: 'rejected',
      reason: 'http_error',
    });
    const crawled = world.web.calls.length;
    const { entries } = await world.run();
    expect(world.web.calls.length).toBe(crawled * 2);
    expect(entries[0]?.site?.fromCache).toBe(false);
  });

  it('asks a site again when its robots.txt answered with a server error', async () => {
    const answer = {
      status: 503,
      finalUrl: `${SITE}/robots.txt`,
      contentType: 'text/html',
      body: 'busy',
    };
    const world = await makeWorld({
      orgs: orgs(),
      returns: [{}],
      pages: { [`${SITE}/robots.txt`]: answer },
    });
    await world.run();
    const crawled = world.web.calls.length;
    const { entries } = await world.run();
    expect(world.web.calls.length).toBe(crawled * 2);
    expect(entries[0]?.site?.fromCache).toBe(false);
  });

  it.each([403, 404, 410])('remembers that a site answered HTTP %i', async (status) => {
    const answer = { status, finalUrl: `${SITE}/`, contentType: 'text/html', body: 'no' };
    const world = await makeWorld({
      orgs: orgs(),
      returns: [{}],
      pages: { [`${SITE}/`]: answer },
    });
    await world.run();
    const crawled = world.web.calls.length;
    const { entries } = await world.run();
    expect(world.web.calls).toHaveLength(crawled);
    expect(entries[0]?.site?.fromCache).toBe(true);
  });

  it('saves the version with every check', async () => {
    const world = await makeWorld({ orgs: orgs(), returns: [{}] });
    await world.run();
    const file = path.join(cacheDir, SITE_CHECKS_FILE_NAME);
    const saved = JSON.parse(await readFile(file, 'utf8')) as Record<
      string,
      Record<string, { version?: number }>
    >;
    expect(saved[SITE]?.['Oxnard Food Bank']?.version).toBe(SITE_CHECK_VERSION);
  });

  it.each([
    ['another version', SITE_CHECK_VERSION + 1],
    ['no version', undefined],
  ])('checks again when a saved check has %s', async (_label, version) => {
    const world = await makeWorld({ orgs: orgs(), returns: [{}] });
    await world.run();
    const crawled = world.web.calls.length;
    const file = path.join(cacheDir, SITE_CHECKS_FILE_NAME);
    const saved = JSON.parse(await readFile(file, 'utf8')) as Record<
      string,
      Record<string, { version?: number }>
    >;
    saved[SITE]!['Oxnard Food Bank']!.version = version;
    await writeFile(file, JSON.stringify(saved));

    const { entries } = await world.run();
    expect(world.web.calls.length).toBeGreaterThan(crawled);
    expect(entries[0]?.site?.fromCache).toBe(false);
  });

  it('checks again on --refresh-sites, and keeps what it did not check', async () => {
    const world = await makeWorld({ orgs: orgs(), returns: [{}] });
    await world.run();
    const file = path.join(cacheDir, SITE_CHECKS_FILE_NAME);
    const saved = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
    saved['https://other.example.org'] = {
      'Other Group': {
        version: SITE_CHECK_VERSION,
        checkedAt: NOW.toISOString(),
        result: { status: 'rejected', reason: 'parked' },
      },
    };
    await writeFile(file, JSON.stringify(saved));

    const crawled = world.web.calls.length;
    const { entries } = await world.run({ refreshSites: true });
    expect(world.web.calls.length).toBeGreaterThan(crawled);
    expect(entries[0]?.site?.fromCache).toBe(false);
    const after = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
    expect(after['https://other.example.org']).toBeDefined();
    expect(after[SITE]).toBeDefined();
  });

  it('checks again after 30 days', async () => {
    const world = await makeWorld({ orgs: orgs(), returns: [{}] });
    await world.run();
    const crawled = world.web.calls.length;
    await world.run({ now: new Date(NOW.getTime() + 29 * DAY_MS) });
    expect(world.web.calls).toHaveLength(crawled);
    await world.run({ now: new Date(NOW.getTime() + 31 * DAY_MS) });
    expect(world.web.calls.length).toBeGreaterThan(crawled);
  });

  it('checks every site when the saved file cannot be read', async () => {
    const world = await makeWorld({ orgs: orgs(), returns: [{}] });
    await writeFile(path.join(cacheDir, SITE_CHECKS_FILE_NAME), '{ not json');
    await world.run();
    expect(world.web.calls.length).toBeGreaterThan(0);
    expect(world.lines.some((line) => line.includes('could not be read'))).toBe(true);
    JSON.parse(await readFile(path.join(cacheDir, SITE_CHECKS_FILE_NAME), 'utf8'));
  });

  describe('when several organizations file one address', () => {
    const named = organization({ ein: '111111111', name: 'Oxnard Food Bank' });
    const other = organization({ ein: '222222222', name: 'Santa Barbara Kennel Club' });
    const returns = [{ ein: named.ein }, { ein: other.ein }];

    it.each([
      ['the named organization first', [named, other]],
      ['the other organization first', [other, named]],
    ])('crawls once and judges each name for itself, with %s', async (_label, order) => {
      const world = await makeWorld({
        orgs: order,
        returns,
        pages: sitePages(SITE, named.name),
      });
      const { counts } = await world.run();

      expect(world.web.calls.length).toBe(new Set(world.web.calls).size);
      const patches = new Map(world.store.applied.map((call) => [call.id, call.patch]));
      expect(patches.get(named.id)?.website).toBe(SITE);
      expect(patches.get(named.id)?.donate_url).toBe(DONATE);
      expect(patches.get(other.id)?.website).toBeUndefined();
      expect(patches.get(other.id)?.donate_url).toBeUndefined();
      expect(counts.websites).toBe(1);
      expect(counts.site_rejections.name_missing).toBe(1);
    });

    it('gives neither one a Donate link when the site names them both', async () => {
      const first = organization({ ein: '111111111', name: 'Oxnard Food Bank' });
      const second = organization({
        id: 'second-id',
        ein: '222222222',
        name: 'Oxnard Food Pantry',
      });
      const pages = sitePages(SITE, 'Oxnard Food Bank and Oxnard Food Pantry');
      const world = await makeWorld({ orgs: [first, second], returns, pages });
      const { counts } = await world.run();
      for (const call of world.store.applied) {
        expect(call.patch.website).toBe(SITE);
        expect(call.patch.donate_url).toBeUndefined();
      }
      expect(counts.websites).toBe(2);
      expect(counts.donate_links).toBe(0);
    });

    it('stays at no requests on the next run, with each name answered for itself', async () => {
      const world = await makeWorld({
        orgs: [named, other],
        returns,
        pages: sitePages(SITE, named.name),
      });
      await world.run();
      const crawled = world.web.calls.length;
      const { counts } = await world.run();
      expect(world.web.calls).toHaveLength(crawled);
      expect(counts.websites).toBe(1);
      expect(counts.site_rejections.name_missing).toBe(1);
    });
  });
});

describe('one organization failing', () => {
  const first = organization({ ein: '111111111' });
  const second = organization({ ein: '222222222' });

  it('counts a return that cannot be found and carries on', async () => {
    const world = await makeWorld({
      orgs: [first, second],
      returns: [{ ein: first.ein, missing: true }, { ein: second.ein }],
    });
    const { counts, entries } = await world.run();
    expect(counts.failed).toBe(1);
    expect(world.store.applied.map((call) => call.id)).toEqual([second.id]);
    expect(entries.map((entry) => entry.skipped)).toEqual(['failed', null]);
    expect(entries[0]?.error).toContain(objectIdFor(first.ein));
    expect(world.lines.some((line) => line.includes(`${first.ein}`))).toBe(true);
  });

  it('counts a write that fails and carries on', async () => {
    const world = await makeWorld({
      orgs: [first, second],
      returns: [{ ein: first.ein }, { ein: second.ein }],
    });
    world.store.applyImpl = (id, patch) => {
      if (id === first.id) throw new Error('row is locked');
      return fieldsOf(patch);
    };
    const { counts, entries } = await world.run();
    expect(counts.failed).toBe(1);
    expect(counts.missions).toBe(1);
    expect(entries[0]?.error).toBe('row is locked');
  });
});

describe('a value the database refuses', () => {
  it('counts what the function did not write as edited during the run', async () => {
    const world = await makeWorld({ orgs: [organization()], returns: [{}] });
    world.store.applyImpl = () => ['website'];
    const { counts, entries } = await world.run();
    expect(counts.missions).toBe(0);
    expect(counts.websites).toBe(1);
    expect(counts.skipped_edited).toBe(1);
    expect(entries[0]?.written).toEqual(['website']);
    expect(entries[0]?.keptAsEdited).toEqual([
      'mission',
      'description',
      'donate_url',
      'match_vector',
    ]);
  });
});

describe('a dry run', () => {
  it('writes nothing to the database and reports what a real run would write', async () => {
    const world = await makeWorld({ orgs: [organization()], returns: [{}] });
    const { counts, entries } = await world.run({ dryRun: true });
    expect(world.store.preflights).toBe(0);
    expect(world.store.applied).toEqual([]);
    expect(world.store.logs).toEqual([]);
    expect(counts.missions).toBe(1);
    expect(counts.websites).toBe(1);
    expect(entries[0]?.patch?.mission).toBe(MISSION);
    expect(entries[0]?.written).toEqual([
      'mission',
      'description',
      'website',
      'donate_url',
      'match_vector',
    ]);
    expect(world.lines.some((line) => line.startsWith('Dry run: nothing was written'))).toBe(true);
  });

  it('passes the limit to the store', async () => {
    const orgs = [organization({ ein: '111111111' }), organization({ ein: '222222222' })];
    const world = await makeWorld({ orgs, returns: [] });
    const { counts, entries } = await world.run({ dryRun: true, limit: 1 });
    expect(counts.examined).toBe(1);
    expect(entries).toHaveLength(1);
  });
});

describe('the missing-migration stop', () => {
  it('stops before any download when the migration has not been applied', async () => {
    const world = await makeWorld({ orgs: [organization()], returns: [{}] });
    world.store.preflightError = new MissingMigrationError();
    const run = world.run();
    await expect(run).rejects.toBeInstanceOf(MissingMigrationError);
    await expect(run).rejects.toThrow(FILING_MIGRATION_FILE);
    expect(world.irs.requests).toEqual([]);
    expect(world.web.calls).toEqual([]);
    expect(world.store.applied).toEqual([]);
    expect(world.store.logs).toEqual([]);
  });

  it('stops the run when a write finds it missing', async () => {
    const orgs = Array.from({ length: 40 }, (_, index) =>
      organization({ ein: String(100000000 + index) }),
    );
    const world = await makeWorld({
      orgs,
      returns: orgs.map((row) => ({ ein: row.ein, website: 'N/A' })),
      pages: {},
    });
    // Only the first write fails, so what stops the others is the stop and not their own errors.
    world.store.applyImpl = (_id, patch) => {
      if (world.store.applied.length === 1) throw new MissingMigrationError();
      return fieldsOf(patch);
    };
    await expect(world.run({ concurrency: 2 })).rejects.toBeInstanceOf(MissingMigrationError);
    expect(world.store.applied.length).toBeLessThan(5);
    expect(world.store.logs).toEqual([]);
  });
});

describe('the import log', () => {
  it('records a real run, with labels the Data screen can show', async () => {
    const world = await makeWorld({
      orgs: [organization(), organization({ ein: '222222222', claimed_by: 'member-1' })],
      returns: [{}],
    });
    await world.run();
    expect(world.store.preflights).toBe(1);
    expect(world.store.logs).toHaveLength(1);
    const row = world.store.logs[0]!;
    expect(row.source).toBe('irs_filings');
    expect(row.started_at).toBe(NOW.toISOString());
    expect(row.finished_at).toEqual(expect.any(String));
    expect(row.note).toContain(`Index years ${THIS_YEAR}, ${THIS_YEAR - 1}, ${THIS_YEAR - 2}`);
    expect(countLines(row.counts)).toEqual([
      'Organizations examined: 2',
      'With a filing: 1',
      'Missions: 1',
      'Descriptions: 1',
      'Websites: 1',
      'Donate links: 1',
      'Websites taken back: 0',
      'Donate links taken back: 0',
      'Vectors changed: 1',
      'Skipped as claimed: 1',
      'Skipped as edited: 0',
      'Sites rejected: 0',
      'Failed: 0',
    ]);
  });

  it('names the rejections and the limit in the note', async () => {
    const world = await makeWorld({
      orgs: [organization(), organization({ ein: '222222222' })],
      returns: [{}],
      pages: sitePages(SITE, 'Santa Barbara Kennel Club'),
    });
    await world.run({ limit: 1 });
    expect(world.store.logs[0]?.note).toContain('Organization limit: 1.');
    expect(world.store.logs[0]?.note).toContain(
      'Site rejections: organization not named on the page 1.',
    );
  });

  it('records a run that stops part way, with the counts so far', async () => {
    const world = await makeWorld({ orgs: [organization()], returns: [{}], indexYears: [] });
    await expect(world.run()).rejects.toThrow(/no e-file index/);
    expect(world.store.logs).toHaveLength(1);
    expect(world.store.logs[0]?.note).toMatch(/^Stopped: /);
    expect(world.store.logs[0]?.counts).toMatchObject({ examined: 1 });
  });

  it('does not let a log failure undo the run', async () => {
    const world = await makeWorld({ orgs: [organization()], returns: [{}] });
    world.store.insertRunLog = async () => {
      throw new Error('import_logs is unhappy');
    };
    const { counts } = await world.run();
    expect(counts.missions).toBe(1);
    expect(world.lines.some((line) => line.includes('import_logs is unhappy'))).toBe(true);
  });
});

describe('the IRS files', () => {
  it('downloads three index years and the Form 990-N file once in 7 days', async () => {
    const world = await makeWorld({ orgs: [organization()], returns: [{}] });
    await world.run();
    expect(new Set(world.irs.requests)).toEqual(
      new Set([
        filingIndexUrl(THIS_YEAR),
        filingIndexUrl(THIS_YEAR - 1),
        filingIndexUrl(THIS_YEAR - 2),
        EPOSTCARD_URL,
      ]),
    );
    const requests = world.irs.requests.length;
    await world.run({ now: new Date(NOW.getTime() + 6 * DAY_MS) });
    expect(world.irs.requests).toHaveLength(requests);
  });

  it('downloads again once a saved file is over 7 days old', async () => {
    const world = await makeWorld({ orgs: [organization()], returns: [{}] });
    await world.run();
    const requests = world.irs.requests.length;
    const old = new Date(NOW.getTime() - 8 * DAY_MS);
    await utimes(path.join(cacheDir, `index_${THIS_YEAR - 1}.csv`), old, old);
    await world.run();
    expect(world.irs.requests.slice(requests)).toEqual([filingIndexUrl(THIS_YEAR - 1)]);
  });

  it('keeps using a saved index when the IRS answers that the file does not exist', async () => {
    const world = await makeWorld({ orgs: [organization()], returns: [{}] });
    await world.run();
    const old = new Date(NOW.getTime() - 8 * DAY_MS);
    await utimes(path.join(cacheDir, `index_${THIS_YEAR}.csv`), old, old);
    delete world.files[filingIndexUrl(THIS_YEAR)];

    const { counts } = await world.run();
    expect(counts.missions).toBe(1);
    expect(world.store.logs.at(-1)?.note).toContain(
      `Index years ${THIS_YEAR}, ${THIS_YEAR - 1}, ${THIS_YEAR - 2}`,
    );
    expect(world.lines).toContain(
      `The IRS has no ${THIS_YEAR} e-file index today, so using the copy already saved`,
    );
  });

  it('passes over a year the IRS has not posted yet', async () => {
    const january = new Date(Date.UTC(THIS_YEAR + 1, 0, 5));
    const world = await makeWorld({
      orgs: [organization()],
      returns: [{}],
      indexYears: [THIS_YEAR, THIS_YEAR - 1, THIS_YEAR - 2],
    });
    const { counts } = await world.run({ now: january });
    expect(counts.missions).toBe(1);
    expect(world.irs.requests.slice(0, 4)).toEqual([
      filingIndexUrl(THIS_YEAR + 1),
      filingIndexUrl(THIS_YEAR),
      filingIndexUrl(THIS_YEAR - 1),
      filingIndexUrl(THIS_YEAR - 2),
    ]);
  });

  it('reads a return out of its batch and keeps it for the next run', async () => {
    const xml = returnXml({});
    const objectId = objectIdFor(EIN);
    const batch = buildZip([{ name: `${objectId}_public.xml`, data: utf8(xml) }]);
    const csv = [INDEX_HEADER, indexRow({})].join('\n');
    const irs = fakeFileServer({
      [filingIndexUrl(THIS_YEAR)]: utf8(csv),
      [filingIndexUrl(THIS_YEAR - 1)]: utf8(`${INDEX_HEADER}\n`),
      [filingIndexUrl(THIS_YEAR - 2)]: utf8(`${INDEX_HEADER}\n`),
      [EPOSTCARD_URL]: buildZip([{ name: POSTCARD_FILE_NAME, data: utf8('\n') }]),
      [`https://apps.irs.gov/pub/epostcard/990/xml/${THIS_YEAR}/${THIS_YEAR}_TEOS_XML_01A.zip`]:
        batch,
    });
    const web = fakePages(sitePages(SITE, 'Oxnard Food Bank'));
    const store = new FakeFilingStore([organization()]);
    await runFilingEnrichment({
      store,
      cacheDir,
      limit: null,
      dryRun: false,
      skipSites: false,
      refreshSites: false,
      log: () => undefined,
      now: NOW,
      fetchImpl: irs.fetch,
      fetchPage: web.fetchPage,
    });
    expect(store.applied[0]?.patch.mission).toBe(MISSION);
    expect(await readFile(path.join(cacheDir, RETURNS_DIR_NAME, `${objectId}.xml`), 'utf8')).toBe(
      xml,
    );
  });
});

describe('the summary', () => {
  it('reads as plain lines with no em or en dash', async () => {
    const world = await makeWorld({
      orgs: [organization()],
      returns: [{}],
      pages: sitePages(SITE, 'Santa Barbara Kennel Club'),
    });
    await world.run();
    expect(world.lines).toEqual(
      expect.arrayContaining([
        'Organizations examined: 1',
        'With a filing: 1',
        'Missions: 1',
        'Descriptions: 1',
        'Websites: 0',
        'Donate links: 0',
        'Websites taken back: 0',
        'Donate links taken back: 0',
        'Vectors changed: 1',
        'Skipped as claimed: 0',
        'Skipped as edited: 0',
        'Site rejections: 1 (organization not named on the page 1)',
        'Failures: 0',
      ]),
    );
    for (const line of world.lines) {
      expect(line).not.toMatch(new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`));
    }
  });

  it('lists every organization in the order the store gave them', async () => {
    const orgs = ['333333333', '111111111', '222222222'].map((ein) => organization({ ein }));
    const world = await makeWorld({ orgs, returns: [] });
    const { entries } = await world.run();
    expect(entries.map((entry) => entry.ein)).toEqual(['333333333', '111111111', '222222222']);
  });
});

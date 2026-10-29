import { mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CITIES } from '@/data/cities';
import {
  FOUNDING_PARTNER_VECTORS,
  NEW_WEST_SYMPHONY_EIN,
  seedVectorFromNtee,
  SERRA_CROSS_CONSERVANCY_EIN,
  STARTUP_VENTURA_EIN,
} from '@/lib/match/vectors';
import type { Database } from '@/lib/supabase/database.types';
import {
  ADMIN_ONLY_NEWS_COLUMNS,
  ADMIN_ONLY_ORGANIZATION_COLUMNS,
  type Organization,
} from '@/lib/supabase/types';
import { BMF_FILE_NAME } from './download';
import { BMF_COLUMNS, type BmfRow } from './parse-bmf';
import {
  BATCH_SIZE,
  breakdownSettingsRows,
  chunkForFilter,
  donorMatchTurnsOff,
  EXISTING_ORGANIZATION_COLUMNS,
  FakeImportStore,
  FILTER_CHAR_BUDGET,
  FIXTURE_FILE_NAMES,
  FOUNDING_PARTNER_REACH,
  FOUNDING_PARTNER_WEBSITES,
  foundingPartnerReach,
  ImportRefusedError,
  INCLUDE_SUBSECTIONS,
  keepsProPublicaRevenue,
  MIN_KEPT_SHARE,
  ORGANIZATION_REQUIRED_COLUMNS,
  organizationIdFromEin,
  refreshUpdateFor,
  revenueTaxPeriodFor,
  runImport,
  slugCandidates,
  SupabaseImportStore,
  taxPeriodFrom,
  type HiddenOrganization,
  type OrganizationRefresh,
  type RunImportOptions,
  type RunImportResult,
} from './run-import';

const NOW = new Date('2026-10-27T12:00:00.000Z');
const NEW_WEST = '770406042';
const STARTUP_VENTURA = '392204612';
const SERRA_CROSS = '208615264';

/** A file row with every BMF column, defaults for a plain active 501(c)(3) public charity. */
function bmf(fields: Partial<BmfRow>): BmfRow {
  const row = {} as BmfRow;
  for (const column of BMF_COLUMNS) row[column] = '';
  Object.assign(row, {
    STATE: 'CA',
    SUBSECTION: '03',
    FOUNDATION: '15',
    STATUS: '01',
    RULING: '200001',
    FILING_REQ_CD: '01',
    ...fields,
  });
  return row;
}

function csv(rows: readonly BmfRow[]): string {
  const lines = [BMF_COLUMNS.join(',')];
  for (const row of rows) lines.push(BMF_COLUMNS.map((column) => row[column]).join(','));
  return `${lines.join('\n')}\n`;
}

const ROWS = {
  newWest: bmf({
    EIN: NEW_WEST,
    NAME: 'NEW WEST SYMPHONY ASSOCIATION',
    STREET: '2100 E THOUSAND OAKS BLVD STE D',
    CITY: 'THOUSAND OAKS',
    ZIP: '91362-2914',
    FOUNDATION: '16',
    RULING: '199601',
    REVENUE_AMT: '1916153',
    NTEE_CD: 'A680',
    TAX_PERIOD: '202412',
  }),
  startupVentura: bmf({
    EIN: STARTUP_VENTURA,
    NAME: 'STARTUP VENTURA',
    STREET: '101 N ASHWOOD AVE APT 1012',
    CITY: 'VENTURA',
    ZIP: '93003-1857',
    RULING: '202507',
    FILING_REQ_CD: '02',
    REVENUE_AMT: '0',
    NTEE_CD: 'S20',
    TAX_PERIOD: '202606',
  }),
  learning: bmf({
    EIN: '100000001',
    NAME: 'OXNARD LEARNING CENTER',
    CITY: 'OXNARD',
    ZIP: '93030',
    RULING: '201001',
    REVENUE_AMT: '250000',
    NTEE_CD: 'B20',
    TAX_PERIOD: '202312',
  }),
  civicLeague: bmf({
    EIN: '100000002',
    NAME: 'VENTURA CIVIC LEAGUE',
    CITY: 'VENTURA',
    ZIP: '93001',
    SUBSECTION: '04',
    FOUNDATION: '00',
    REVENUE_AMT: '60000',
    NTEE_CD: 'W20',
    TAX_PERIOD: '202306',
  }),
  farmBureau: bmf({
    EIN: '100000003',
    NAME: 'OJAI FARM BUREAU',
    CITY: 'OJAI',
    ZIP: '93023',
    SUBSECTION: '05',
    FOUNDATION: '00',
  }),
  foundation: bmf({
    EIN: '100000004',
    NAME: 'SMITH FAMILY FOUNDATION',
    CITY: 'CAMARILLO',
    ZIP: '93010',
    FOUNDATION: '04',
    REVENUE_AMT: '5000000',
    NTEE_CD: 'T20',
    TAX_PERIOD: '202412',
  }),
  malibu: bmf({ EIN: '100000005', NAME: 'MALIBU ARTS', CITY: 'MALIBU', ZIP: '90265' }),
  outreach: bmf({ EIN: '100000006', NAME: 'OXNARD OUTREACH', CITY: 'OXNARD', ZIP: '90210' }),
  ojai1: bmf({
    EIN: '111111234',
    NAME: 'OJAI YOUTH FUND',
    CITY: 'OJAI',
    ZIP: '93023',
    NTEE_CD: 'O50',
  }),
  ojai2: bmf({
    EIN: '222221234',
    NAME: 'OJAI YOUTH FUND',
    CITY: 'OJAI',
    ZIP: '93023',
    NTEE_CD: 'O50',
  }),
  ojai3: bmf({
    EIN: '333331234',
    NAME: 'OJAI YOUTH FUND',
    CITY: 'OJAI',
    ZIP: '93023',
    NTEE_CD: 'O50',
  }),
  oldHall: bmf({
    EIN: '100000007',
    NAME: 'FILLMORE OLD HALL',
    CITY: 'FILLMORE',
    ZIP: '93015',
    STATUS: '12',
  }),
  sanDiego: bmf({ EIN: '100000008', NAME: 'SAN DIEGO ZOO', CITY: 'SAN DIEGO', ZIP: '92101' }),
};

const ALL_ROWS = Object.values(ROWS);

/**
 * Serra Cross Conservancy's row in the October 2026 file. Kept out of ROWS so the counts the other
 * tests check stay as they are; the founding partner reach tests add it.
 */
const SERRA_CROSS_ROW = bmf({
  EIN: SERRA_CROSS,
  NAME: 'SERRA CROSS CONSERVANCY',
  STREET: 'PO BOX 48',
  CITY: 'VENTURA',
  ZIP: '93002-0048',
  RULING: '200711',
  FILING_REQ_CD: '02',
  REVENUE_AMT: '0',
  NTEE_CD: 'A80',
  TAX_PERIOD: '202512',
});

const ZERO_COUNTS = {
  new: 0,
  updated: 0,
  dropped: 0,
  reviewed: 0,
  skipped_subsection: 0,
  revoked: 0,
  notified: 0,
};

/** Every organizations column, as database.types.ts declares the Row. */
const ROW_COLUMNS = [
  'admin_hidden',
  'cause_areas',
  'cities_served',
  'city',
  'city_normalized',
  'claimed_by',
  'countywide',
  'created_at',
  'description',
  'donate_url',
  'donor_match_eligible',
  'ein',
  'featured',
  'featured_comped',
  'foundation_code',
  'founding_partner',
  'id',
  'irs_last_seen_at',
  'irs_status',
  'logo_path',
  'match_vector',
  'merged_into',
  'mission',
  'name',
  'ntee_code',
  'phone',
  'propublica_checked_at',
  'propublica_url',
  'revenue_amount',
  'revenue_band',
  'revenue_source',
  'revenue_tax_period',
  'ruling_year',
  'search_tsv',
  'slug',
  'sort_name',
  'source',
  'state',
  'street',
  'subsection',
  'updated_at',
  'verified',
  'website',
  'zip',
];

const STATS_KEYS = [
  'stats.organizations_count',
  'stats.cities_count',
  'stats.revenue_sum',
  'stats.revenue_count',
  'stats.as_of',
  'stats.by_city',
  'stats.by_cause_area',
  'stats.by_subsection',
];

const noFetch = (async () => {
  throw new Error('the test must not reach the network');
}) as unknown as typeof fetch;

describe('runImport', () => {
  let cacheDir: string;
  let fixturesDir: string;
  let lines: string[];

  beforeEach(async () => {
    cacheDir = await mkdtemp(path.join(os.tmpdir(), 'vcn-import-cache-'));
    fixturesDir = await mkdtemp(path.join(os.tmpdir(), 'vcn-import-fixtures-'));
    lines = [];
  });

  afterEach(async () => {
    await rm(cacheDir, { recursive: true, force: true });
    await rm(fixturesDir, { recursive: true, force: true });
  });

  /** Write the file into the cache with the run's own time as its mtime, so it is never stale. */
  async function writeCachedFile(rows: readonly BmfRow[], fileTime: Date): Promise<void> {
    const filePath = path.join(cacheDir, BMF_FILE_NAME);
    await writeFile(filePath, csv(rows), 'utf8');
    await utimes(filePath, fileTime, fileTime);
  }

  async function run(
    rows: readonly BmfRow[],
    store: FakeImportStore,
    overrides: Partial<RunImportOptions> = {},
  ): Promise<RunImportResult> {
    await writeCachedFile(rows, overrides.now ?? NOW);
    return runImport({
      mode: 'seed',
      dryRun: false,
      fresh: false,
      cacheDir,
      fixturesDir,
      store,
      log: (line) => lines.push(line),
      now: NOW,
      fetchImpl: noFetch,
      ...overrides,
    });
  }

  it('imports the county rows on a first run with vectors, cause areas and founding flags', async () => {
    const store = new FakeImportStore(() => NOW);
    const result = await run(ALL_ROWS, store);

    expect(result.rowsRead).toBe(ALL_ROWS.length);
    expect(result.kept).toBe(10);
    expect(result.reviewOnly).toBe(1);
    expect(result.flaggedForReview).toBe(2);
    expect(result.hidden).toEqual([]);
    expect(result.counts).toEqual({
      ...ZERO_COUNTS,
      new: 10,
      reviewed: 2,
      skipped_subsection: 1,
    });
    expect(store.organizations.size).toBe(10);
    expect(store.get('100000003')).toBeUndefined();
    expect(store.get('100000005')).toBeUndefined();
    expect(store.get('100000008')).toBeUndefined();

    const learning = store.get('100000001') as Organization;
    expect(learning.slug).toBe('oxnard-learning-center-oxnard');
    expect(learning.cause_areas).toEqual(['education', 'youth']);
    expect(learning.match_vector).toEqual(seedVectorFromNtee('B20', 250_000, '01'));
    expect(learning.revenue_band).toBe('$250K to $1M');
    expect(learning.revenue_source).toBe('irs_bmf');
    expect(learning.revenue_tax_period).toBe('202312');
    expect(learning.donor_match_eligible).toBe(true);
    expect(learning.irs_last_seen_at).toBe(NOW.toISOString());
    expect(learning.source).toBe('irs_bmf');
    expect(learning.verified).toBe(false);
    expect(learning.featured).toBe(false);
    expect(learning.cities_served).toEqual([]);
    expect(learning.admin_hidden).toBe(false);
    expect(learning.merged_into).toBeNull();

    const newWest = store.get(NEW_WEST) as Organization;
    expect(newWest.slug).toBe('new-west-symphony-association-thousand-oaks');
    expect(newWest.founding_partner).toBe(true);
    expect(newWest.featured).toBe(true);
    expect(newWest.verified).toBe(true);
    expect(newWest.countywide).toBe(true);
    expect(newWest.cities_served).toEqual([...CITIES]);
    expect(newWest.website).toBe('https://newwestsymphony.org');
    expect(newWest.match_vector).toEqual(FOUNDING_PARTNER_VECTORS[NEW_WEST]);
    expect(newWest.cause_areas).toEqual(['arts_culture', 'education', 'youth']);
    expect(newWest.source).toBe('manual');
    expect(newWest.revenue_amount).toBe(1_916_153);
    expect(newWest.revenue_tax_period).toBe('202412');
    expect(newWest.admin_hidden).toBe(false);
    expect(newWest.merged_into).toBeNull();

    const startupVentura = store.get(STARTUP_VENTURA) as Organization;
    expect(startupVentura.slug).toBe('startup-ventura-ventura');
    expect(startupVentura.founding_partner).toBe(true);
    expect(startupVentura.website).toBe('https://startupventura.com');
    expect(startupVentura.match_vector).toEqual(FOUNDING_PARTNER_VECTORS[STARTUP_VENTURA]);
    expect(startupVentura.cause_areas).toEqual([
      'education',
      'economic_opportunity',
      'community_civic',
    ]);
    expect(startupVentura.revenue_band).toBe('Small organization');
    // A Form 990-N filer: the file's zero is not a return line, so no tax period is stored for it.
    expect(startupVentura.revenue_amount).toBe(0);
    expect(startupVentura.revenue_tax_period).toBeNull();
  });

  it('lists 04 organizations without Donor Match, skips other subsections and keeps T out of matching', async () => {
    const store = new FakeImportStore(() => NOW);
    await run(ALL_ROWS, store);
    expect([...INCLUDE_SUBSECTIONS].sort()).toEqual(['03', '04', '06']);
    expect(store.get('100000002')?.donor_match_eligible).toBe(false);
    expect(store.get('100000002')?.subsection).toBe('04');
    expect(store.get('100000004')?.donor_match_eligible).toBe(false);
    expect(store.get('100000004')?.cause_areas).toEqual([]);
    expect(store.get('100000003')).toBeUndefined();
  });

  it('records review rows with the reason and the raw row, kept or not', async () => {
    const store = new FakeImportStore(() => NOW);
    await run(ALL_ROWS, store);
    expect(store.reviews).toHaveLength(2);
    const malibu = store.reviews.find((r) => r.ein === '100000005');
    expect(malibu?.reason).toMatch(/ZIP 90265 straddles the county line with Los Angeles County/);
    expect(malibu?.name).toBe('MALIBU ARTS');
    expect(malibu?.raw).toEqual(ROWS.malibu);
    const outreach = store.reviews.find((r) => r.ein === '100000006');
    expect(outreach?.reason).toMatch(
      /City Oxnard matched but ZIP 90210 is not on the county ZIP list/,
    );
    expect(store.get('100000006')?.city_normalized).toBe('Oxnard');
  });

  it('writes a review row once per EIN and reason, resolved or not, across runs', async () => {
    const store = new FakeImportStore(() => NOW);
    await run(ALL_ROWS, store);
    expect(store.reviews).toHaveLength(2);
    for (const review of store.reviews) review.resolved = true;

    const second = await run(ALL_ROWS, store, { mode: 'refresh' });
    const third = await run(ALL_ROWS, store, { mode: 'refresh' });
    expect(store.reviews).toHaveLength(2);
    expect(store.reviews.filter((r) => !r.resolved)).toHaveLength(0);
    expect(second.counts.reviewed).toBe(0);
    expect(second.flaggedForReview).toBe(2);
    expect(third.counts.reviewed).toBe(0);

    // A new reason for a known EIN is a new row.
    const moved = bmf({ ...ROWS.outreach, ZIP: '' });
    const rows = ALL_ROWS.map((row) => (row.EIN === '100000006' ? moved : row));
    const fourth = await run(rows, store, { mode: 'refresh' });
    expect(fourth.counts.reviewed).toBe(1);
    expect(store.reviews).toHaveLength(3);
    expect(store.reviews[2].reason).toMatch(/the row has no five-digit ZIP/);
    expect(store.reviews[2].resolved).toBe(false);
  });

  it('resolves slug collisions with the last four EIN digits, then the full EIN', async () => {
    const store = new FakeImportStore(() => NOW);
    await run(ALL_ROWS, store);
    expect(store.get('111111234')?.slug).toBe('ojai-youth-fund-ojai');
    expect(store.get('222221234')?.slug).toBe('ojai-youth-fund-ojai-1234');
    expect(store.get('333331234')?.slug).toBe('ojai-youth-fund-ojai-333331234');
  });

  it('resolves a collision with a slug that already exists in the store', async () => {
    const store = new FakeImportStore(() => NOW);
    store.seed([{ ein: '999999999', slug: 'ojai-youth-fund-ojai', name: 'Ojai Youth Fund' }]);
    await run([ROWS.ojai1], store);
    expect(store.get('111111234')?.slug).toBe('ojai-youth-fund-ojai-1234');
    expect(store.get('999999999')?.slug).toBe('ojai-youth-fund-ojai');
  });

  it('counts only active imported organizations in the public summary and settings', async () => {
    const store = new FakeImportStore(() => NOW);
    const result = await run(ALL_ROWS, store);
    expect(store.get('100000007')?.irs_status).toBe('revoked');
    expect(result.summary.total).toBe(9);
    expect(result.summary.byCity).toEqual({
      'Thousand Oaks': 1,
      Ventura: 2,
      Oxnard: 2,
      Camarillo: 1,
      Ojai: 3,
    });
    expect(result.summary.revenueSum).toBe(7_226_153);
    expect(result.summary.revenueCount).toBe(5);
    expect(result.summary.byDonorMatchEligible).toEqual({ eligible: 7, ineligible: 2 });
    expect(result.asOf).toEqual({ month: 'October', year: 2026 });
    expect(result.summaryText).toContain('Organizations imported: 9');
    expect(result.summaryText).toContain(
      'Source: IRS Exempt Organizations Business Master File, October 2026',
    );
    expect(lines).toContain(result.summaryText);

    const bmfSource = 'Source: IRS Exempt Organizations Business Master File, October 2026';
    expect([...store.settings.keys()]).toEqual(STATS_KEYS);
    expect(store.settings.get('stats.organizations_count')).toEqual({
      value: 9,
      source: bmfSource,
    });
    expect(store.settings.get('stats.cities_count')).toEqual({
      value: 10,
      source: 'Source: incorporated cities of Ventura County, October 2026',
    });
    expect(store.settings.get('stats.revenue_sum')).toEqual({
      value: 7_226_153,
      source: 'Source: IRS EO BMF revenue field, October 2026',
    });
    expect(store.settings.get('stats.revenue_count')).toEqual({
      value: 5,
      source: 'Source: IRS EO BMF revenue field, October 2026',
    });
    expect(store.settings.get('stats.as_of')).toEqual({ value: 'October 2026', source: bmfSource });
    // The breakdowns the script prints reach settings too (SPEC 7.5), largest first.
    expect(store.settings.get('stats.by_city')).toEqual({
      value: { Ojai: 3, Oxnard: 2, Ventura: 2, Camarillo: 1, 'Thousand Oaks': 1 },
      source: bmfSource,
    });
    expect(Object.keys((store.settings.get('stats.by_city') as { value: object }).value)).toEqual([
      'Ojai',
      'Oxnard',
      'Ventura',
      'Camarillo',
      'Thousand Oaks',
    ]);
    // From the NTEE seed of every kept row (the founding partners' own vectors are applied to the
    // stored rows, not to the file summary): A680 and S20 give one cause each, B20 two, O50 one,
    // W20 civic life; a blank NTEE code (the Z row) and T20 list none.
    expect(store.settings.get('stats.by_cause_area')).toEqual({
      value: {
        Youth: 4,
        'Community and civic life': 1,
        'Arts and culture': 1,
        'Economic opportunity': 1,
        Education: 1,
      },
      source: bmfSource,
    });
    expect(store.settings.get('stats.by_subsection')).toEqual({
      value: { '03': 8, '04': 1 },
      source: bmfSource,
    });

    expect(store.logs).toHaveLength(1);
    expect(store.logs[0].source).toBe('irs_bmf');
    expect(store.logs[0].started_at).toBe(NOW.toISOString());
    expect(store.logs[0].counts).toEqual({ ...result.counts, hidden_eins: [] });
    expect(store.logs[0].note).toMatch(/^seed from eo_ca\.csv, October 2026/);
  });

  it('refreshes only the IRS columns and leaves member edits, founding flags, the source and the slug alone', async () => {
    const store = new FakeImportStore(() => NOW);
    await run(ALL_ROWS, store);

    const edited = store.get('100000001') as Organization;
    store.organizations.set('100000001', {
      ...edited,
      mission: 'Tutoring for every Oxnard student.',
      description: 'Longer text.',
      website: 'https://example.org',
      donate_url: 'https://example.org/give',
      logo_path: 'logos/x/logo.png',
      cause_areas: ['education'],
      match_vector: { ...seedVectorFromNtee('B20', 250_000, '01'), 'cause.youth': 0 },
      cities_served: ['Oxnard', 'Port Hueneme'],
      countywide: true,
      verified: true,
      featured: true,
      donor_match_eligible: false,
      claimed_by: '11111111-1111-4111-8111-111111111111',
    });

    const later = new Date('2026-11-27T12:00:00.000Z');
    const renamed = bmf({
      ...ROWS.learning,
      NAME: 'OXNARD LEARNING CENTER INC',
      REVENUE_AMT: '300000',
      TAX_PERIOD: '202412',
    });
    const rows = ALL_ROWS.map((row) => (row.EIN === '100000001' ? renamed : row));
    const result = await run(rows, store, { mode: 'refresh', now: later });

    expect(result.counts).toEqual({ ...ZERO_COUNTS, updated: 10, skipped_subsection: 1 });
    expect(result.flaggedForReview).toBe(2);
    const after = store.get('100000001') as Organization;
    expect(after.name).toBe('Oxnard Learning Center Inc');
    expect(after.revenue_amount).toBe(300_000);
    expect(after.revenue_tax_period).toBe('202412');
    expect(after.slug).toBe('oxnard-learning-center-oxnard');
    expect(after.mission).toBe('Tutoring for every Oxnard student.');
    expect(after.description).toBe('Longer text.');
    expect(after.website).toBe('https://example.org');
    expect(after.donate_url).toBe('https://example.org/give');
    expect(after.logo_path).toBe('logos/x/logo.png');
    expect(after.cause_areas).toEqual(['education']);
    expect(after.match_vector).toEqual({
      ...seedVectorFromNtee('B20', 250_000, '01'),
      'cause.youth': 0,
    });
    expect(after.cities_served).toEqual(['Oxnard', 'Port Hueneme']);
    expect(after.countywide).toBe(true);
    expect(after.verified).toBe(true);
    expect(after.featured).toBe(true);
    expect(after.donor_match_eligible).toBe(false);
    expect(after.claimed_by).toBe('11111111-1111-4111-8111-111111111111');
    expect(after.created_at).toBe(NOW.toISOString());
    expect(after.source).toBe('irs_bmf');

    const newWest = store.get(NEW_WEST) as Organization;
    expect(newWest.founding_partner).toBe(true);
    expect(newWest.featured).toBe(true);
    expect(newWest.verified).toBe(true);
    expect(newWest.countywide).toBe(true);
    expect(newWest.website).toBe('https://newwestsymphony.org');
    expect(newWest.match_vector).toEqual(FOUNDING_PARTNER_VECTORS[NEW_WEST]);
    expect(newWest.cities_served).toEqual([...CITIES]);
    expect(newWest.irs_last_seen_at).toBe(later.toISOString());
    // The founding partner keeps source 'manual', so it never joins the absent-from-file check.
    expect(newWest.source).toBe('manual');
    expect(store.get(STARTUP_VENTURA)?.source).toBe('manual');
    const listed = await store.listIrsOrganizations();
    expect(listed.some((row) => row.ein === NEW_WEST)).toBe(false);
    expect(listed.some((row) => row.ein === STARTUP_VENTURA)).toBe(false);
  });

  it('keeps an admin hide and a merge through every refresh and never sends the admin-only columns', async () => {
    const store = new FakeImportStore(() => NOW);
    await run(ALL_ROWS, store);
    const target = store.get('111111234') as Organization;
    // A merge: the source is hidden and points at the organization it was merged into.
    store.organizations.set('222221234', {
      ...(store.get('222221234') as Organization),
      admin_hidden: true,
      merged_into: target.id,
    });
    // A plain hide.
    store.organizations.set('100000001', {
      ...(store.get('100000001') as Organization),
      admin_hidden: true,
    });
    // A merge whose source the next file no longer lists.
    store.organizations.set('333331234', {
      ...(store.get('333331234') as Organization),
      admin_hidden: true,
      merged_into: target.id,
    });

    const refreshed: object[] = [];
    const updateRefreshFields = store.updateRefreshFields.bind(store);
    store.updateRefreshFields = async (rows) => {
      refreshed.push(...rows);
      return updateRefreshFields(rows);
    };
    const later = new Date('2026-11-27T12:00:00.000Z');
    const renamed = bmf({ ...ROWS.learning, NAME: 'OXNARD LEARNING CENTER INC' });
    const rows = ALL_ROWS.map((row) => (row.EIN === '100000001' ? renamed : row)).filter(
      (row) => row.EIN !== '333331234',
    );
    const result = await run(rows, store, { mode: 'refresh', now: later });

    expect(refreshed).toHaveLength(9);
    const adminOnly: string[] = [...ADMIN_ONLY_ORGANIZATION_COLUMNS, ...ADMIN_ONLY_NEWS_COLUMNS];
    for (const row of refreshed) {
      for (const column of adminOnly) expect(row, column).not.toHaveProperty(column);
    }
    const merged = store.get('222221234') as Organization;
    expect(merged.admin_hidden).toBe(true);
    expect(merged.merged_into).toBe(target.id);
    // The IRS still lists it, so its status stays active; the hide, not the status, keeps it off the site.
    expect(merged.irs_status).toBe('active');
    expect(merged.irs_last_seen_at).toBe(later.toISOString());
    const hidden = store.get('100000001') as Organization;
    expect(hidden.admin_hidden).toBe(true);
    expect(hidden.merged_into).toBeNull();
    expect(hidden.name).toBe('Oxnard Learning Center Inc');
    expect(store.get('111111234')?.admin_hidden).toBe(false);
    // A hidden, merged organization that left the file is marked unknown as before, and the
    // absent-from-file check leaves its hide and its merge target as the admin set them.
    expect(result.counts.dropped).toBe(1);
    expect(store.get('333331234')).toMatchObject({
      irs_status: 'unknown',
      admin_hidden: true,
      merged_into: target.id,
    });
  });

  it('refreshes a founding partner that seed.sql inserted without touching its source or flags', async () => {
    const store = new FakeImportStore(() => NOW);
    store.seed([
      {
        ein: NEW_WEST,
        slug: 'new-west-symphony-association-thousand-oaks',
        name: 'New West Symphony Association',
        website: 'https://newwestsymphony.org',
        source: 'manual',
        founding_partner: true,
        featured: true,
        verified: true,
        countywide: true,
        cities_served: [...CITIES],
        match_vector: FOUNDING_PARTNER_VECTORS[NEW_WEST],
        cause_areas: ['arts_culture', 'education', 'youth'],
      },
    ]);
    const result = await run(ALL_ROWS, store);
    expect(result.counts.new).toBe(9);
    expect(result.counts.updated).toBe(1);
    const newWest = store.get(NEW_WEST) as Organization;
    expect(newWest.source).toBe('manual');
    expect(newWest.founding_partner).toBe(true);
    expect(newWest.street).toMatch(/^2100 E Thousand Oaks/);
    expect(newWest.zip).toBe('91362-2914');
    expect(newWest.revenue_amount).toBe(1_916_153);
    expect(newWest.irs_last_seen_at).toBe(NOW.toISOString());
    expect((await store.listIrsOrganizations()).some((row) => row.ein === NEW_WEST)).toBe(false);
  });

  it('takes an organization the file reclassifies out of Donor Match, and never puts one back', async () => {
    const store = new FakeImportStore(() => NOW);
    await run(ALL_ROWS, store);
    expect(store.get('100000001')?.donor_match_eligible).toBe(true);
    expect(store.get('100000004')?.donor_match_eligible).toBe(false);
    // A member opted Ojai Youth Fund out of Donor Match.
    store.organizations.set('111111234', {
      ...(store.get('111111234') as Organization),
      donor_match_eligible: false,
    });

    const refreshed: Record<string, unknown>[] = [];
    const updateRefreshFields = store.updateRefreshFields.bind(store);
    store.updateRefreshFields = async (rows) => {
      refreshed.push(...(rows as unknown as Record<string, unknown>[]));
      return updateRefreshFields(rows);
    };
    const later = new Date('2026-11-27T12:00:00.000Z');
    const rows = ALL_ROWS.map((row) => {
      // A public charity the IRS now lists as a private non-operating foundation (SPEC 7.3).
      if (row.EIN === '100000001') return bmf({ ...ROWS.learning, FOUNDATION: '04' });
      // A private foundation the IRS now lists as a public charity outside group T.
      if (row.EIN === '100000004')
        return bmf({ ...ROWS.foundation, FOUNDATION: '15', NTEE_CD: 'B20' });
      // A founding partner keeps the eligibility seed.sql gave it, whatever the file says.
      if (row.EIN === NEW_WEST) return bmf({ ...ROWS.newWest, FOUNDATION: '04' });
      return row;
    });
    await run(rows, store, { mode: 'refresh', now: later });

    expect(store.get('100000001')?.donor_match_eligible).toBe(false);
    expect(store.get('100000001')?.foundation_code).toBe('04');
    // Turning the flag on is left to an admin: a false may be an opt-out or an admin's choice.
    expect(store.get('100000004')?.donor_match_eligible).toBe(false);
    expect(store.get('111111234')?.donor_match_eligible).toBe(false);
    expect(store.get(NEW_WEST)?.donor_match_eligible).toBe(true);
    const withFlag = refreshed.filter((row) => 'donor_match_eligible' in row);
    expect(withFlag).toEqual([
      expect.objectContaining({ ein: '100000001', donor_match_eligible: false }),
    ]);
    expect(lines.some((line) => line.startsWith('1 organizations left Donor Match'))).toBe(true);
  });

  it('keeps an organization first seen revoked in Donor Match once the IRS lists it as active', async () => {
    const store = new FakeImportStore(() => NOW);
    await run(ALL_ROWS, store);
    const oldHall = store.get('100000007') as Organization;
    expect(oldHall.irs_status).toBe('revoked');
    // Donor Match leaves it out while it is revoked (match_candidates requires active).
    expect(oldHall.donor_match_eligible).toBe(true);

    const rows = ALL_ROWS.map((row) =>
      row.EIN === '100000007' ? bmf({ ...ROWS.oldHall, STATUS: '01' }) : row,
    );
    await run(rows, store, { mode: 'refresh' });
    expect(store.get('100000007')).toMatchObject({
      irs_status: 'active',
      donor_match_eligible: true,
    });
  });

  it('sends ein, name and the stored slug with every refresh row through the Supabase store', async () => {
    const existing = [
      { ein: '100000001', slug: 'oxnard-learning-center-oxnard', source: 'irs_bmf' },
      { ein: NEW_WEST, slug: 'new-west-symphony-association-thousand-oaks', source: 'manual' },
    ].map((row) => ({
      id: organizationIdFromEin(row.ein),
      founding_partner: row.source === 'manual',
      irs_status: 'active',
      revenue_source: 'irs_bmf',
      revenue_tax_period: null,
      subsection: '03',
      foundation_code: '15',
      ntee_code: 'B20',
      donor_match_eligible: true,
      ...row,
    }));
    const { calls, client } = recordedClient((call) => {
      const params = query(call);
      if (call.method !== 'GET' || !call.url.includes('/organizations?')) return [];
      if (params.get('select') === EXISTING_ORGANIZATION_COLUMNS.join(',')) {
        const wanted =
          params
            .get('ein')
            ?.replace(/^in\.\(|\)$/g, '')
            .split(',') ?? [];
        return existing.filter((row) => wanted.includes(row.ein));
      }
      if (params.get('select') === 'ein,irs_status') {
        return existing
          .filter((row) => row.source === 'irs_bmf')
          .map(({ ein, irs_status }) => ({ ein, irs_status }));
      }
      return [];
    });
    await writeCachedFile(ALL_ROWS, NOW);
    const result = await runImport({
      mode: 'refresh',
      dryRun: false,
      fresh: false,
      cacheDir,
      fixturesDir,
      store: new SupabaseImportStore(client),
      log: (line) => lines.push(line),
      now: NOW,
      fetchImpl: noFetch,
    });
    expect(result.counts.updated).toBe(2);

    const refreshes = calls.filter(
      (call) =>
        call.method === 'POST' &&
        call.url.includes('/organizations?') &&
        call.prefer?.includes('merge-duplicates'),
    );
    const bodies = refreshes.flatMap((call) => call.body as Record<string, unknown>[]);
    expect(bodies.map((row) => row.ein).sort()).toEqual(['100000001', NEW_WEST]);
    for (const row of bodies) {
      for (const column of ORGANIZATION_REQUIRED_COLUMNS) {
        expect(row[column], `${String(row.ein)} ${column}`).toEqual(expect.any(String));
      }
      expect(row.slug).toBe(existing.find((stored) => stored.ein === row.ein)?.slug);
    }
    // The run went on past the refresh to the settings and the success log.
    expect(calls.some((call) => call.url.includes('/settings?'))).toBe(true);
    const logs = calls.filter((call) => call.url.includes('/import_logs'));
    expect((logs.at(-1)?.body as { note: string }).note).toMatch(/^refresh from eo_ca\.csv/);
  });

  it('marks IRS organizations missing from the file unknown on refresh and leaves manual rows alone', async () => {
    const store = new FakeImportStore(() => NOW);
    store.seed([
      { ein: '100000099', slug: 'gone-ventura', name: 'Gone', source: 'irs_bmf' },
      { ein: '100000098', slug: 'manual-ventura', name: 'Manual', source: 'manual' },
      {
        ein: '100000097',
        slug: 'old-ventura',
        name: 'Old',
        source: 'irs_bmf',
        irs_status: 'unknown',
      },
    ]);
    const seeded = await run(ALL_ROWS, store);
    expect(seeded.counts.dropped).toBe(0);
    expect(store.get('100000099')?.irs_status).toBe('active');

    const result = await run(ALL_ROWS, store, { mode: 'refresh' });
    expect(result.counts.dropped).toBe(1);
    expect(store.get('100000099')?.irs_status).toBe('unknown');
    expect(store.get('100000098')?.irs_status).toBe('active');
    expect(store.get('100000097')?.irs_status).toBe('unknown');
    expect(store.organizations.size).toBe(13);
    expect(store.logs[1].counts).toEqual({ ...result.counts, hidden_eins: ['100000099'] });
  });

  it('counts an organization whose status leaves active as revoked and drops it from the summary', async () => {
    const store = new FakeImportStore(() => NOW);
    await run(ALL_ROWS, store);
    const rows = ALL_ROWS.map((row) =>
      row.EIN === '100000001' ? bmf({ ...ROWS.learning, STATUS: '12' }) : row,
    );
    const result = await run(rows, store, { mode: 'refresh' });
    expect(result.counts.revoked).toBe(1);
    expect(store.get('100000001')?.irs_status).toBe('revoked');
    expect(result.summary.total).toBe(8);
    expect(store.logs[1].counts).toEqual({ ...result.counts, hidden_eins: ['100000001'] });
  });

  it('tells the member of a claimed profile that was hidden, by either route (SPEC 12)', async () => {
    const store = new FakeImportStore(() => NOW);
    store.seed([
      {
        ein: '100000099',
        slug: 'gone-ventura',
        name: 'Gone Ventura',
        source: 'irs_bmf',
        claimed_by: 'p-gone',
      },
    ]);
    store.profiles.set('p-gone', { email: 'gone@example.org' });
    store.profiles.set('p-learning', { email: 'director@example.org' });
    store.profiles.set('p-ojai', { email: null });
    await run(ALL_ROWS, store);
    store.organizations.set('100000001', {
      ...(store.get('100000001') as Organization),
      claimed_by: 'p-learning',
    });
    store.organizations.set('111111234', {
      ...(store.get('111111234') as Organization),
      claimed_by: 'p-ojai',
    });

    const notified: HiddenOrganization[] = [];
    const rows = ALL_ROWS.map((row) =>
      row.EIN === '100000001' ? bmf({ ...ROWS.learning, STATUS: '12' }) : row,
    );
    const result = await run(rows, store, {
      mode: 'refresh',
      notify: async (organization) => {
        notified.push(organization);
        return organization.ein !== '100000099';
      },
    });

    expect(result.hidden).toEqual([
      {
        ein: '100000001',
        name: 'Oxnard Learning Center',
        email: 'director@example.org',
        reason: 'revoked',
      },
      { ein: '100000099', name: 'Gone Ventura', email: 'gone@example.org', reason: 'unknown' },
    ]);
    expect(notified.map((o) => o.ein)).toEqual(['100000001', '100000099']);
    expect(result.counts).toMatchObject({ revoked: 1, dropped: 1, notified: 1 });
    expect(store.logs[1].counts).toEqual({
      ...result.counts,
      hidden_eins: ['100000001', '100000099'],
    });
    // The notice goes out after the status is written, and a profile that stays active is untouched.
    expect(store.get('100000001')?.irs_status).toBe('revoked');
    expect(store.get('100000099')?.irs_status).toBe('unknown');
    expect(store.get('111111234')?.irs_status).toBe('active');
  });

  it('logs a notice that throws and finishes the run; without notify nobody is emailed', async () => {
    const store = new FakeImportStore(() => NOW);
    store.profiles.set('p-learning', { email: 'director@example.org' });
    await run(ALL_ROWS, store);
    store.organizations.set('100000001', {
      ...(store.get('100000001') as Organization),
      claimed_by: 'p-learning',
    });
    const rows = ALL_ROWS.map((row) =>
      row.EIN === '100000001' ? bmf({ ...ROWS.learning, STATUS: '12' }) : row,
    );
    const failing = await run(rows, store, {
      mode: 'refresh',
      notify: async () => {
        throw new Error('Resend is down');
      },
    });
    expect(failing.counts.notified).toBe(0);
    expect(failing.hidden).toHaveLength(1);
    expect(lines.some((line) => /Could not notify the member for EIN 100000001/.test(line))).toBe(
      true,
    );

    // Already revoked: nothing new is hidden on the next run.
    const again = await run(rows, store, { mode: 'refresh' });
    expect(again.hidden).toEqual([]);
    expect(again.counts.notified).toBe(0);
  });

  it('keeps ProPublica revenue when its filing is at least as recent as the file', async () => {
    const store = new FakeImportStore(() => NOW);
    await run(ALL_ROWS, store);
    const learning = store.get('100000001') as Organization;
    store.organizations.set('100000001', {
      ...learning,
      revenue_amount: 999_999,
      revenue_band: '$250K to $1M',
      revenue_source: 'propublica',
      revenue_tax_period: '202412',
      propublica_url: 'https://projects.propublica.org/nonprofits/organizations/100000001',
    });
    const civic = store.get('100000002') as Organization;
    store.organizations.set('100000002', {
      ...civic,
      revenue_amount: 70_000,
      revenue_source: 'propublica',
      revenue_tax_period: '202212',
    });

    await run(ALL_ROWS, store, { mode: 'refresh' });
    const keptRow = store.get('100000001') as Organization;
    expect(keptRow.revenue_amount).toBe(999_999);
    expect(keptRow.revenue_source).toBe('propublica');
    expect(keptRow.revenue_tax_period).toBe('202412');
    expect(keptRow.propublica_url).toBe(
      'https://projects.propublica.org/nonprofits/organizations/100000001',
    );
    expect(keptRow.irs_last_seen_at).toBe(NOW.toISOString());

    const replaced = store.get('100000002') as Organization;
    expect(replaced.revenue_amount).toBe(60_000);
    expect(replaced.revenue_source).toBe('irs_bmf');
    expect(replaced.revenue_tax_period).toBe('202306');
  });

  it('refuses a file that keeps too few of the organizations the last file had, writing nothing', async () => {
    const store = new FakeImportStore(() => NOW);
    await run(ALL_ROWS, store);
    expect(store.logs).toHaveLength(1);
    const before = new Map(store.organizations);
    const settingsBefore = new Map(store.settings);

    // A header-only file in refresh mode: the case that would otherwise hide the whole Directory.
    const error = await run([], store, { mode: 'refresh' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ImportRefusedError);
    expect((error as ImportRefusedError).kept).toBe(0);
    expect((error as ImportRefusedError).baseline).toBe(8);
    expect((error as Error).message).toMatch(/Refused eo_ca\.csv: it keeps 0 Ventura County rows/);
    expect(store.organizations).toEqual(before);
    expect(store.settings).toEqual(settingsBefore);
    expect([...store.organizations.values()].every((row) => row.irs_status !== 'unknown')).toBe(
      true,
    );
    expect(store.calls.filter((call) => /insert|update|upsert|mark/.test(call))).toEqual([
      'insertOrganizations',
      'insertImportReview',
      'upsertSettings',
      'insertImportLog',
      'insertImportLog',
    ]);
    expect(store.logs).toHaveLength(2);
    expect(store.logs[1].counts).toBeNull();
    expect(store.logs[1].note).toMatch(/^refresh failed: Refused eo_ca\.csv/);

    // Seed mode is guarded too, so a re-run never publishes a zero Stat.
    const seedError = await run([ROWS.learning], store).catch((e: unknown) => e);
    expect(seedError).toBeInstanceOf(ImportRefusedError);
    expect(store.settings).toEqual(settingsBefore);
  });

  it('allows the few percent of churn a real month brings', async () => {
    const store = new FakeImportStore(() => NOW);
    await run(ALL_ROWS, store);
    expect(MIN_KEPT_SHARE).toBe(0.9);
    const rows = ALL_ROWS.filter((row) => row.EIN !== '333331234');
    const result = await run(rows, store, { mode: 'refresh' });
    expect(result.kept).toBe(9);
    expect(result.counts.dropped).toBe(1);
    expect(store.get('333331234')?.irs_status).toBe('unknown');
  });

  it('records a failed run in import_logs and rethrows', async () => {
    const store = new FakeImportStore(() => NOW);
    await expect(run(ALL_ROWS, store, { fresh: true })).rejects.toThrow(
      /the test must not reach the network/,
    );
    expect(store.organizations.size).toBe(0);
    expect(store.logs).toHaveLength(1);
    expect(store.logs[0]).toMatchObject({
      source: 'irs_bmf',
      started_at: NOW.toISOString(),
      counts: null,
      note: 'seed failed: the test must not reach the network',
    });
    expect(store.logs[0].finished_at).not.toBeNull();
  });

  it('writes the fixtures on a dry run and touches nothing in the store', async () => {
    const store = new FakeImportStore(() => NOW);
    const result = await run(ALL_ROWS, store, { dryRun: true });

    expect(store.calls).toEqual([]);
    expect(store.organizations.size).toBe(0);
    expect(result.fixtures).toEqual({
      organizations: path.join(fixturesDir, FIXTURE_FILE_NAMES.organizations),
      stats: path.join(fixturesDir, FIXTURE_FILE_NAMES.stats),
      summary: path.join(fixturesDir, FIXTURE_FILE_NAMES.summary),
    });
    expect(result.counts.new).toBe(10);

    const organizations = JSON.parse(
      await readFile(path.join(fixturesDir, FIXTURE_FILE_NAMES.organizations), 'utf8'),
    ) as Organization[];
    expect(organizations).toHaveLength(10);
    for (const row of organizations) {
      expect(Object.keys(row).sort()).toEqual(ROW_COLUMNS);
      expect(row.id).toBe(organizationIdFromEin(row.ein));
      expect(row.created_at).toBe(NOW.toISOString());
      expect(row.updated_at).toBe(NOW.toISOString());
      expect(row.search_tsv).toBeNull();
      expect(row.claimed_by).toBeNull();
      expect(row.mission).toBeNull();
      expect(row.admin_hidden).toBe(false);
      expect(row.merged_into).toBeNull();
    }
    const newWest = organizations.find((row) => row.ein === NEW_WEST) as Organization;
    expect(newWest.founding_partner).toBe(true);
    expect(newWest.featured).toBe(true);
    expect(newWest.verified).toBe(true);
    expect(newWest.countywide).toBe(true);
    expect(newWest.cities_served).toEqual([...CITIES]);
    expect(newWest.website).toBe('https://newwestsymphony.org');
    expect(newWest.match_vector).toEqual(FOUNDING_PARTNER_VECTORS[NEW_WEST]);
    expect(newWest.source).toBe('manual');
    const startupVentura = organizations.find((row) => row.ein === STARTUP_VENTURA) as Organization;
    expect(startupVentura.founding_partner).toBe(true);
    expect(startupVentura.match_vector).toEqual(FOUNDING_PARTNER_VECTORS[STARTUP_VENTURA]);
    expect(startupVentura.source).toBe('manual');
    expect(organizations.find((row) => row.ein === '100000007')?.irs_status).toBe('revoked');

    const stats = JSON.parse(
      await readFile(path.join(fixturesDir, FIXTURE_FILE_NAMES.stats), 'utf8'),
    ) as { key: string; value: { value: unknown; source: string } }[];
    expect(stats.map((row) => row.key)).toEqual(STATS_KEYS);
    expect(stats[0].value).toEqual({
      value: 9,
      source: 'Source: IRS Exempt Organizations Business Master File, October 2026',
    });
    for (const row of stats) expect(row.value.source).toMatch(/^Source: .*, October 2026$/);

    const summary = await readFile(path.join(fixturesDir, FIXTURE_FILE_NAMES.summary), 'utf8');
    expect(summary).toContain('Organizations imported: 9');
    expect(summary).toContain('Rows for review: 2 (1 reviewed without import)');
    expect(summary).toContain('Rows skipped by subsection: 1');
    expect(summary).toContain('Organizations in organizations.json: 10');
    expect(summary).toContain(`Dry run on ${NOW.toISOString()} from eo_ca.csv`);
    expect(summary).not.toContain(String.fromCharCode(0x2014));
  });

  it('never refuses a dry run, which has no baseline', async () => {
    const store = new FakeImportStore(() => NOW);
    store.seed([{ ein: '100000099', slug: 'gone-ventura', name: 'Gone', source: 'irs_bmf' }]);
    const result = await run([], store, { dryRun: true, mode: 'refresh' });
    expect(result.kept).toBe(0);
    expect(store.calls).toEqual([]);
  });

  it('writes the same fixture bytes twice', async () => {
    const store = new FakeImportStore(() => NOW);
    await run(ALL_ROWS, store, { dryRun: true });
    const first = await readFile(path.join(fixturesDir, FIXTURE_FILE_NAMES.organizations), 'utf8');
    await run(ALL_ROWS, store, { dryRun: true });
    const second = await readFile(path.join(fixturesDir, FIXTURE_FILE_NAMES.organizations), 'utf8');
    expect(second).toBe(first);
    expect(first.split('\n')).toHaveLength(13);
  });

  it('gives each founding partner its own reach on a first run: Serra Cross serves Ventura only', async () => {
    const store = new FakeImportStore(() => NOW);
    const result = await run([...ALL_ROWS, SERRA_CROSS_ROW], store);
    expect(result.counts.new).toBe(11);

    const serraCross = store.get(SERRA_CROSS) as Organization;
    expect(serraCross.slug).toBe('serra-cross-conservancy-ventura');
    expect(serraCross.name).toBe('Serra Cross Conservancy');
    expect(serraCross.city_normalized).toBe('Ventura');
    expect(serraCross.founding_partner).toBe(true);
    expect(serraCross.featured).toBe(true);
    expect(serraCross.verified).toBe(true);
    expect(serraCross.donor_match_eligible).toBe(true);
    expect(serraCross.countywide).toBe(false);
    expect(serraCross.cities_served).toEqual(['Ventura']);
    expect(serraCross.website).toBe('https://serracrosspark.com');
    expect(serraCross.match_vector).toEqual(FOUNDING_PARTNER_VECTORS[SERRA_CROSS]);
    expect(serraCross.match_vector).toEqual(seedVectorFromNtee('A80', 0, '02'));
    expect(serraCross.cause_areas).toEqual(['arts_culture']);
    expect(serraCross.source).toBe('manual');
    expect(serraCross.revenue_amount).toBe(0);
    expect(serraCross.revenue_band).toBe('Small organization');
    expect(serraCross.ruling_year).toBe(2007);

    // The SPEC 6.4 partners stay countywide with all ten cities.
    for (const ein of [NEW_WEST, STARTUP_VENTURA]) {
      const partner = store.get(ein) as Organization;
      expect(partner.countywide, ein).toBe(true);
      expect(partner.cities_served, ein).toEqual([...CITIES]);
    }
  });

  it('never overwrites a founding partner flag, website, vector, cities_served or countywide on refresh', async () => {
    const store = new FakeImportStore(() => NOW);
    await run([...ALL_ROWS, SERRA_CROSS_ROW], store);

    // Luke tunes Serra Cross's vector and website in the dashboard after the first run.
    const tuned = {
      ...(FOUNDING_PARTNER_VECTORS[SERRA_CROSS] as Record<string, number>),
      'cause.environment': 0.6,
    };
    const first = store.get(SERRA_CROSS) as Organization;
    store.organizations.set(SERRA_CROSS, {
      ...first,
      match_vector: tuned,
      website: 'https://serracrosspark.com/visit',
    });

    const later = new Date('2026-11-27T12:00:00.000Z');
    const moved = bmf({ ...SERRA_CROSS_ROW, STREET: 'PO BOX 49', ZIP: '93002-0049' });
    const result = await run([...ALL_ROWS, moved], store, { mode: 'refresh', now: later });
    expect(result.counts.updated).toBe(11);
    expect(result.counts.new).toBe(0);

    const serraCross = store.get(SERRA_CROSS) as Organization;
    expect(serraCross.street).toBe('PO Box 49');
    expect(serraCross.zip).toBe('93002-0049');
    expect(serraCross.irs_last_seen_at).toBe(later.toISOString());
    expect(serraCross.founding_partner).toBe(true);
    expect(serraCross.featured).toBe(true);
    expect(serraCross.verified).toBe(true);
    expect(serraCross.countywide).toBe(false);
    expect(serraCross.cities_served).toEqual(['Ventura']);
    expect(serraCross.website).toBe('https://serracrosspark.com/visit');
    expect(serraCross.match_vector).toEqual(tuned);
    expect(serraCross.source).toBe('manual');
    const listed = await store.listIrsOrganizations();
    expect(listed.some((row) => row.ein === SERRA_CROSS)).toBe(false);

    for (const ein of [NEW_WEST, STARTUP_VENTURA]) {
      const partner = store.get(ein) as Organization;
      expect(partner.countywide, ein).toBe(true);
      expect(partner.cities_served, ein).toEqual([...CITIES]);
      expect(partner.source, ein).toBe('manual');
    }
  });

  it('refreshes Serra Cross as seed.sql inserted it without touching its reach or source', async () => {
    const store = new FakeImportStore(() => NOW);
    store.seed([
      {
        ein: SERRA_CROSS,
        slug: 'serra-cross-conservancy-ventura',
        name: 'Serra Cross Conservancy',
        website: 'https://serracrosspark.com',
        source: 'manual',
        founding_partner: true,
        featured: true,
        verified: true,
        countywide: false,
        cities_served: ['Ventura'],
        match_vector: FOUNDING_PARTNER_VECTORS[SERRA_CROSS],
        cause_areas: ['arts_culture'],
      },
    ]);
    const result = await run([...ALL_ROWS, SERRA_CROSS_ROW], store);
    expect(result.counts.new).toBe(10);
    expect(result.counts.updated).toBe(1);
    const serraCross = store.get(SERRA_CROSS) as Organization;
    expect(serraCross.countywide).toBe(false);
    expect(serraCross.cities_served).toEqual(['Ventura']);
    expect(serraCross.source).toBe('manual');
    expect(serraCross.street).toBe('PO Box 48');
    expect(serraCross.revenue_band).toBe('Small organization');
  });

  it('writes Serra Cross into the dry run fixtures with its Ventura-only reach', async () => {
    const store = new FakeImportStore(() => NOW);
    await run([...ALL_ROWS, SERRA_CROSS_ROW], store, { dryRun: true });
    const organizations = JSON.parse(
      await readFile(path.join(fixturesDir, FIXTURE_FILE_NAMES.organizations), 'utf8'),
    ) as Organization[];
    const serraCross = organizations.find((row) => row.ein === SERRA_CROSS) as Organization;
    expect(serraCross).toMatchObject({
      founding_partner: true,
      featured: true,
      verified: true,
      countywide: false,
      cities_served: ['Ventura'],
      website: 'https://serracrosspark.com',
      source: 'manual',
      match_vector: FOUNDING_PARTNER_VECTORS[SERRA_CROSS],
    });
  });
});

describe('FOUNDING_PARTNER_REACH', () => {
  it('names every founding partner, as the vectors and websites do', () => {
    const eins = Object.keys(FOUNDING_PARTNER_VECTORS).sort();
    expect(Object.keys(FOUNDING_PARTNER_REACH).sort()).toEqual(eins);
    expect(Object.keys(FOUNDING_PARTNER_WEBSITES).sort()).toEqual(eins);
    expect(eins).toEqual(
      [NEW_WEST_SYMPHONY_EIN, STARTUP_VENTURA_EIN, SERRA_CROSS_CONSERVANCY_EIN].sort(),
    );
  });

  it('keeps New West Symphony and Startup Ventura countywide with all ten cities', () => {
    for (const ein of [NEW_WEST_SYMPHONY_EIN, STARTUP_VENTURA_EIN]) {
      expect(foundingPartnerReach(ein), ein).toEqual({ countywide: true, cities_served: CITIES });
    }
  });

  it('gives Serra Cross Conservancy Ventura alone, not countywide, and its own website', () => {
    expect(foundingPartnerReach(SERRA_CROSS_CONSERVANCY_EIN)).toEqual({
      countywide: false,
      cities_served: ['Ventura'],
    });
    expect(FOUNDING_PARTNER_WEBSITES[SERRA_CROSS_CONSERVANCY_EIN]).toBe(
      'https://serracrosspark.com',
    );
  });

  it('gives an EIN without an entry the narrowest reach, never countywide', () => {
    expect(foundingPartnerReach('100000001')).toEqual({ countywide: false, cities_served: [] });
  });
});

describe('organizationIdFromEin', () => {
  it('is a deterministic version 5 style UUID', () => {
    const id = organizationIdFromEin(NEW_WEST);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(organizationIdFromEin(NEW_WEST)).toBe(id);
    expect(organizationIdFromEin(STARTUP_VENTURA)).not.toBe(id);
  });
});

describe('slugCandidates', () => {
  it('offers the base, the base with the last four digits, then the full EIN', () => {
    expect(slugCandidates('ojai-youth-fund-ojai', '111111234')).toEqual([
      'ojai-youth-fund-ojai',
      'ojai-youth-fund-ojai-1234',
      'ojai-youth-fund-ojai-111111234',
    ]);
  });
});

describe('chunkForFilter', () => {
  it('splits by count and by encoded length, never leaving a value out', () => {
    const slugs = Array.from({ length: 1200 }, (_, i) => `organization-number-${i}-ventura`);
    const chunks = chunkForFilter(slugs, 500, 2000);
    expect(chunks.flat()).toEqual(slugs);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(500);
      expect(
        chunk.map((s) => encodeURIComponent(s).length + 3).reduce((a, b) => a + b, 0),
      ).toBeLessThanOrEqual(2000);
    }
    expect(chunks.length).toBeGreaterThan(3);

    const eins = Array.from({ length: 1001 }, (_, i) => String(100000000 + i));
    expect(chunkForFilter(eins).map((c) => c.length)).toEqual([500, 500, 1]);
    expect(chunkForFilter([])).toEqual([]);
    expect(chunkForFilter(['x'.repeat(10_000)], 500, 100)).toEqual([['x'.repeat(10_000)]]);
  });
});

describe('taxPeriodFrom', () => {
  it('accepts YYYYMM and nothing else', () => {
    expect(taxPeriodFrom('202412')).toBe('202412');
    expect(taxPeriodFrom(' 202412 ')).toBe('202412');
    expect(taxPeriodFrom('')).toBeNull();
    expect(taxPeriodFrom('2024-12')).toBeNull();
    expect(taxPeriodFrom(undefined)).toBeNull();
  });
});

describe('revenueTaxPeriodFor', () => {
  it('stores the period only beside a revenue a 990 or 990-EZ filer reported', () => {
    expect(revenueTaxPeriodFor({ TAX_PERIOD: '202412', FILING_REQ_CD: '01' }, 1_916_153)).toBe(
      '202412',
    );
    expect(revenueTaxPeriodFor({ TAX_PERIOD: '202412', FILING_REQ_CD: '00' }, 0)).toBe('202412');
    expect(revenueTaxPeriodFor({ TAX_PERIOD: '202606', FILING_REQ_CD: '02' }, 0)).toBeNull();
    expect(revenueTaxPeriodFor({ TAX_PERIOD: '202606', FILING_REQ_CD: '02' }, 48_000)).toBeNull();
    expect(revenueTaxPeriodFor({ TAX_PERIOD: '202412', FILING_REQ_CD: '01' }, null)).toBeNull();
    expect(revenueTaxPeriodFor({ TAX_PERIOD: '', FILING_REQ_CD: '01' }, 10)).toBeNull();
  });
});

describe('keepsProPublicaRevenue', () => {
  it('keeps a ProPublica filing that is as recent as the file or newer', () => {
    const stored = { revenue_source: 'propublica', revenue_tax_period: '202412' };
    expect(keepsProPublicaRevenue(stored, '202312')).toBe(true);
    expect(keepsProPublicaRevenue(stored, '202412')).toBe(true);
    expect(keepsProPublicaRevenue(stored, '202506')).toBe(false);
    expect(keepsProPublicaRevenue(stored, null)).toBe(true);
  });

  it('never keeps IRS revenue or a ProPublica row without a tax period', () => {
    expect(
      keepsProPublicaRevenue({ revenue_source: 'irs_bmf', revenue_tax_period: '202412' }, '202312'),
    ).toBe(false);
    expect(
      keepsProPublicaRevenue({ revenue_source: 'propublica', revenue_tax_period: null }, '202312'),
    ).toBe(false);
  });
});

describe('ORGANIZATION_REQUIRED_COLUMNS', () => {
  it('lists every organizations column the migrations declare NOT NULL with no default', async () => {
    const dir = path.join(process.cwd(), 'supabase', 'migrations');
    const required: string[] = [];
    for (const file of (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort()) {
      const sql = await readFile(path.join(dir, file), 'utf8');
      const lines: string[] = [];
      const create = /create table public\.organizations \(([\s\S]*?)\n\);/.exec(sql);
      if (create) lines.push(...create[1].split('\n'));
      for (const alter of sql.matchAll(/alter table public\.organizations\s+([\s\S]*?);/g)) {
        lines.push(...alter[1].split('\n').map((line) => line.replace(/^\s*add column\s+/, '  ')));
      }
      for (const line of lines) {
        const column = /^\s+([a-z_]+)\s+(.+?),?$/.exec(line);
        if (!column || column[1] === 'constraint') continue;
        const definition = column[2];
        if (!/\bnot null\b/.test(definition)) continue;
        if (/\b(default|primary key|generated)\b/.test(definition)) continue;
        required.push(column[1]);
      }
    }
    expect(required.sort()).toEqual([...ORGANIZATION_REQUIRED_COLUMNS].sort());
  });
});

describe('donorMatchTurnsOff', () => {
  const eligible = {
    subsection: '03',
    foundation_code: '15',
    ntee_code: 'B20',
    donor_match_eligible: true,
    founding_partner: false,
  };

  it('turns the flag off only on a move from eligible codes to ineligible ones', () => {
    expect(donorMatchTurnsOff(eligible, { ...eligible, foundation_code: '04' })).toBe(true);
    expect(donorMatchTurnsOff(eligible, { ...eligible, subsection: '04' })).toBe(true);
    expect(donorMatchTurnsOff(eligible, { ...eligible, ntee_code: 'T20' })).toBe(true);
    expect(donorMatchTurnsOff(eligible, eligible)).toBe(false);
  });

  it('never writes over an opt-out, a founding partner or codes that were ineligible already', () => {
    const next = { ...eligible, foundation_code: '04' };
    expect(donorMatchTurnsOff({ ...eligible, donor_match_eligible: false }, next)).toBe(false);
    expect(donorMatchTurnsOff({ ...eligible, founding_partner: true }, next)).toBe(false);
    // An admin put a 501(c)(4) into Donor Match: the file did not change, so neither does the flag.
    const admitted = { ...eligible, subsection: '04' };
    expect(donorMatchTurnsOff(admitted, { ...admitted, foundation_code: '04' })).toBe(false);
  });
});

describe('refreshUpdateFor', () => {
  const full: OrganizationRefresh = {
    ein: '100000001',
    name: 'Oxnard Learning Center',
    sort_name: null,
    street: null,
    city: 'Oxnard',
    state: 'CA',
    zip: '93030',
    city_normalized: 'Oxnard',
    ntee_code: 'B20',
    subsection: '03',
    foundation_code: '15',
    revenue_amount: 250_000,
    revenue_band: '$250K to $1M',
    ruling_year: 2010,
    irs_status: 'active',
    source: 'irs_bmf',
    irs_last_seen_at: NOW.toISOString(),
    revenue_source: 'irs_bmf',
    revenue_tax_period: '202312',
  };

  it('never carries an admin-only column', () => {
    const shapes = [
      { source: 'irs_bmf', revenue_source: 'irs_bmf', revenue_tax_period: null },
      { source: 'manual', revenue_source: 'propublica', revenue_tax_period: '202412' },
    ];
    for (const current of shapes) {
      const keys = Object.keys(refreshUpdateFor(current, full));
      for (const column of ['admin_hidden', 'merged_into', 'moderated']) {
        expect(keys).not.toContain(column);
      }
    }
  });

  it('sends every column for a plain IRS row', () => {
    expect(
      refreshUpdateFor(
        { source: 'irs_bmf', revenue_source: 'irs_bmf', revenue_tax_period: '202212' },
        full,
      ),
    ).toEqual(full);
  });

  it('leaves out the revenue columns, the source, or both', () => {
    const keepsRevenue = refreshUpdateFor(
      { source: 'irs_bmf', revenue_source: 'propublica', revenue_tax_period: '202412' },
      full,
    );
    expect(Object.keys(keepsRevenue).sort()).toEqual(
      Object.keys(full)
        .filter((k) => !k.startsWith('revenue_'))
        .sort(),
    );
    const manual = refreshUpdateFor(
      { source: 'manual', revenue_source: 'irs_bmf', revenue_tax_period: null },
      full,
    );
    expect('source' in manual).toBe(false);
    expect(manual.revenue_amount).toBe(250_000);
    const both = refreshUpdateFor(
      { source: 'manual', revenue_source: 'propublica', revenue_tax_period: '202412' },
      full,
    );
    expect(Object.keys(both)).not.toContain('source');
    expect(Object.keys(both)).not.toContain('revenue_amount');
    expect(both.ein).toBe('100000001');
  });
});

describe('breakdownSettingsRows', () => {
  it('orders every breakdown largest first and dates the source line', () => {
    const rows = breakdownSettingsRows(
      {
        total: 4,
        byCity: { Ventura: 1, Ojai: 2, Camarillo: 1 },
        bySubsection: { '04': 1, '03': 3 },
        byCauseArea: { Youth: 2, Education: 2 },
        byDonorMatchEligible: { eligible: 3, ineligible: 1 },
        revenueSum: 0,
        revenueCount: 0,
      },
      { month: 'November', year: 2026 },
    );
    expect(rows.map((row) => row.key)).toEqual([
      'stats.by_city',
      'stats.by_cause_area',
      'stats.by_subsection',
    ]);
    const source = 'Source: IRS Exempt Organizations Business Master File, November 2026';
    expect(rows[0].value).toEqual({ value: { Ojai: 2, Camarillo: 1, Ventura: 1 }, source });
    expect(Object.keys((rows[0].value as { value: object }).value)).toEqual([
      'Ojai',
      'Camarillo',
      'Ventura',
    ]);
    expect(rows[1].value).toEqual({ value: { Education: 2, Youth: 2 }, source });
    expect(rows[2].value).toEqual({ value: { '03': 3, '04': 1 }, source });
  });
});

// ---------------------------------------------------------------------------
// SupabaseImportStore on a recorded fetch: the only code that will touch the database.
// ---------------------------------------------------------------------------

interface RecordedCall {
  method: string;
  url: string;
  prefer: string | null;
  body: unknown;
}

/** A supabase-js client whose fetch records every request and answers with what respond returns. */
function recordedClient(respond: (call: RecordedCall) => unknown = () => []) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: RecordedCall = {
      method: init?.method ?? 'GET',
      url: String(input),
      prefer: new Headers(init?.headers).get('prefer'),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
    };
    calls.push(call);
    return new Response(JSON.stringify(respond(call)), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  const client = createClient<Database>('https://example.supabase.co', 'service-role-key', {
    global: { fetch: fetchImpl },
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  return { calls, client };
}

function query(call: RecordedCall): URLSearchParams {
  return new URL(call.url).searchParams;
}

describe('SupabaseImportStore', () => {
  it('looks slugs up in requests that stay under the gateway URL limit', async () => {
    const slugs = Array.from(
      { length: 4000 },
      (_, i) => `ventura-county-organization-number-${i}-thousand-oaks`,
    );
    const { calls, client } = recordedClient((call) =>
      query(call)
        .get('slug')
        ?.match(/^in\.\((.*)\)$/)?.[1]
        .split(',')
        .slice(0, 1)
        .map((slug) => ({ slug })),
    );
    const store = new SupabaseImportStore(client);
    const taken = await store.fetchTakenSlugs(slugs);

    expect(calls.length).toBeGreaterThan(8);
    expect(calls.length).toBeLessThan(slugs.length / 100);
    const seen: string[] = [];
    for (const call of calls) {
      expect(call.method).toBe('GET');
      expect(call.url.length).toBeLessThan(FILTER_CHAR_BUDGET + 500);
      expect(call.url).toContain('/rest/v1/organizations?select=slug&slug=in.');
      seen.push(
        ...(query(call)
          .get('slug')
          ?.replace(/^in\.\(|\)$/g, '')
          .split(',') ?? []),
      );
    }
    expect(seen).toEqual(slugs);
    expect(taken).toEqual(
      calls.map(
        (call) =>
          query(call)
            .get('slug')
            ?.replace(/^in\.\(|\)$/g, '')
            .split(',')[0],
      ),
    );
  });

  it('reads existing organizations by EIN in batches of 500', async () => {
    const eins = Array.from({ length: 1001 }, (_, i) => String(100000000 + i));
    const { calls, client } = recordedClient((call) =>
      query(call).get('ein')?.startsWith('in.(100000000,')
        ? [{ id: 'id-1', ein: '100000000', slug: 's' }]
        : [],
    );
    const found = await new SupabaseImportStore(client).fetchExistingByEin(eins);
    expect(calls.map((c) => query(c).get('ein')?.split(',').length)).toEqual([500, 500, 1]);
    expect(query(calls[0]).get('select')).toBe(
      'id,ein,slug,source,founding_partner,irs_status,revenue_source,revenue_tax_period,subsection,foundation_code,ntee_code,donor_match_eligible',
    );
    expect(query(calls[0]).get('select')).toBe(EXISTING_ORGANIZATION_COLUMNS.join(','));
    expect(found).toEqual([{ id: 'id-1', ein: '100000000', slug: 's' }]);
  });

  it('inserts with ignore-duplicates on ein and refreshes with merge-duplicates, one batch per key shape', async () => {
    const { calls, client } = recordedClient();
    const store = new SupabaseImportStore(client, 2);
    const row = { ein: '1', slug: 'a', name: 'A' } as unknown as Parameters<
      typeof store.insertOrganizations
    >[0][number];
    await store.insertOrganizations([row, { ...row, ein: '2' }, { ...row, ein: '3' }]);
    expect(calls.map((c) => [c.method, query(c).get('on_conflict'), c.prefer])).toEqual([
      ['POST', 'ein', 'resolution=ignore-duplicates'],
      ['POST', 'ein', 'resolution=ignore-duplicates'],
    ]);
    expect((calls[0].body as unknown[]).length).toBe(2);

    calls.length = 0;
    const base = {
      ein: '1',
      slug: 'a-ventura',
      name: 'A',
      irs_status: 'active',
      revenue_amount: 1,
      revenue_source: 'irs_bmf',
    } as unknown as Parameters<typeof store.updateRefreshFields>[0][number];
    const withoutRevenue = {
      ein: '2',
      slug: 'b-ventura',
      name: 'B',
      irs_status: 'active',
    } as unknown as typeof base;
    await store.updateRefreshFields([base, withoutRevenue, { ...base, ein: '3' }]);
    expect(calls.map((c) => [c.method, query(c).get('on_conflict'), c.prefer])).toEqual([
      ['POST', 'ein', 'resolution=merge-duplicates'],
      ['POST', 'ein', 'resolution=merge-duplicates'],
    ]);
    expect((calls[0].body as { ein: string }[]).map((r) => r.ein)).toEqual(['1', '3']);
    expect((calls[1].body as { ein: string }[]).map((r) => r.ein)).toEqual(['2']);
    for (const call of calls) {
      const keys = (call.body as object[]).map((r) => Object.keys(r).sort().join(','));
      expect(new Set(keys).size).toBe(1);
    }
  });

  it('refuses a refresh row without a NOT NULL column before sending anything, as Postgres would', async () => {
    const { calls, client } = recordedClient();
    const store = new SupabaseImportStore(client);
    const noSlug = { ein: '1', name: 'A', irs_status: 'active' } as unknown as Parameters<
      typeof store.updateRefreshFields
    >[0][number];
    await expect(store.updateRefreshFields([noSlug])).rejects.toThrow(
      /null value in column "slug" .* violates not-null constraint \(EIN 1\)/,
    );
    expect(calls).toHaveLength(0);
    await expect(new FakeImportStore().updateRefreshFields([noSlug])).rejects.toThrow(/"slug"/);
  });

  it('pages the IRS organizations list and marks EINs unknown with a PATCH', async () => {
    const page = Array.from({ length: 1000 }, (_, i) => ({
      ein: String(100000000 + i),
      irs_status: 'active',
    }));
    const { calls, client } = recordedClient((call) =>
      query(call).get('offset') === '0' ? page : page.slice(0, 7),
    );
    const store = new SupabaseImportStore(client);
    const listed = await store.listIrsOrganizations();
    expect(listed).toHaveLength(1007);
    expect(calls.map((c) => [query(c).get('offset'), query(c).get('limit')])).toEqual([
      ['0', '1000'],
      ['1000', '1000'],
    ]);
    expect(query(calls[0]).get('source')).toBe('eq.irs_bmf');
    expect(query(calls[0]).get('order')).toBe('ein.asc');

    calls.length = 0;
    await store.markUnknown(['1', '2']);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('PATCH');
    expect(calls[0].body).toEqual({ irs_status: 'unknown' });
    expect(query(calls[0]).get('ein')).toBe('in.(1,2)');
  });

  it('reads existing reviews, settings, logs and member contacts the way the pipeline expects', async () => {
    const { calls, client } = recordedClient((call) => {
      if (call.url.includes('/import_review')) {
        return [
          { ein: '1', reason: 'r1' },
          { ein: null, reason: 'r2' },
        ];
      }
      if (call.url.includes('/organizations')) {
        return [
          { ein: '1', name: 'One', claimed_by: 'p1' },
          { ein: '2', name: 'Two', claimed_by: 'p2' },
        ];
      }
      if (call.url.includes('/profiles')) return [{ id: 'p1', email: 'one@example.org' }];
      return [];
    });
    const store = new SupabaseImportStore(client);

    expect(await store.fetchExistingReviews(['1', '2'])).toEqual([{ ein: '1', reason: 'r1' }]);
    expect(query(calls[0]).get('select')).toBe('ein,reason');
    expect(query(calls[0]).get('ein')).toBe('in.(1,2)');

    calls.length = 0;
    expect(await store.fetchMemberContacts(['1', '2', '3'])).toEqual([
      { ein: '1', name: 'One', email: 'one@example.org' },
      { ein: '2', name: 'Two', email: null },
    ]);
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual([
      '/rest/v1/organizations',
      '/rest/v1/profiles',
    ]);
    expect(query(calls[0]).get('claimed_by')).toBe('not.is.null');
    expect(query(calls[1]).get('id')).toBe('in.(p1,p2)');

    calls.length = 0;
    expect(await store.fetchMemberContacts([])).toEqual([]);
    expect(calls).toHaveLength(0);

    await store.upsertSettings([{ key: 'stats.as_of', value: { value: 'x', source: 's' } }]);
    expect(calls[0].method).toBe('POST');
    expect(query(calls[0]).get('on_conflict')).toBe('key');
    expect(calls[0].prefer).toBe('resolution=merge-duplicates');

    calls.length = 0;
    await store.insertImportReview([{ ein: '9', reason: 'r' }]);
    await store.insertImportLog({ source: 'irs_bmf', counts: null, note: 'seed failed: x' });
    expect(calls.map((c) => [c.method, new URL(c.url).pathname])).toEqual([
      ['POST', '/rest/v1/import_review'],
      ['POST', '/rest/v1/import_logs'],
    ]);
    expect(calls[1].body).toEqual({ source: 'irs_bmf', counts: null, note: 'seed failed: x' });
  });

  it('turns a PostgREST error into a thrown Error that names the step', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ message: 'permission denied', code: '42501' }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;
    const client = createClient<Database>('https://example.supabase.co', 'k', {
      global: { fetch: fetchImpl },
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });
    const store = new SupabaseImportStore(client);
    await expect(store.listIrsOrganizations()).rejects.toThrow(
      /Listing IRS organizations failed: permission denied/,
    );
    expect(BATCH_SIZE).toBe(500);
  });
});

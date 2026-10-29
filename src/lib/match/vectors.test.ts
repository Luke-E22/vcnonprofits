import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CAUSE_KEYS as CAUSE_AREA_KEYS } from '@/data/cause-areas';
import { FORM_990N_FILING_REQ_CODE, NTEE_MAJOR_GROUPS, nteeMajorGroup } from '@/data/irs-codes';
import {
  NTEE_SEED_GROUPS,
  NTEE_SEED_MAP,
  nteeSeedGroupFor,
  nteeSeedGroupOrUnknown,
  UNKNOWN_NTEE_GROUP,
} from '@/data/ntee-map';
import { scoreOrganization } from './score';
import {
  CAUSE_AREA_MIN_WEIGHT,
  causeAreasFromNtee,
  ESTABLISHED_REVENUE_THRESHOLD,
  FOUNDING_PARTNER_VECTORS,
  isGrantmakerNtee,
  NEW_WEST_SYMPHONY_EIN,
  NEW_WEST_SYMPHONY_REVENUE_AMOUNT,
  seedSize,
  seedVectorFromNtee,
  SERRA_CROSS_CONSERVANCY_EIN,
  sizeFromFilingRequirement,
  sizeFromRevenue,
  STARTUP_VENTURA_EIN,
  STARTUP_VENTURA_FILING_REQ_CODE,
  STARTUP_VENTURA_REVENUE_AMOUNT,
} from './vectors';
import {
  BENEFICIARY_KEYS,
  CAUSE_DIMENSION_KEYS,
  DEFAULT_MATCH_SETTINGS,
  DIMENSION_KEYS,
  HORIZON_KEYS,
} from './types';
import { makeDonor, makeOrg, vector } from './test-helpers';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const SEED_SQL_PATH = join(__dirname, '..', '..', '..', 'supabase', 'seed.sql');

describe('ntee-map', () => {
  it('covers every letter A to Z once, in the irs-codes order, and only T is ineligible', () => {
    expect(NTEE_SEED_GROUPS.map((g) => g.letter)).toEqual(LETTERS);
    expect(NTEE_SEED_GROUPS.map((g) => g.letter)).toEqual(Object.keys(NTEE_MAJOR_GROUPS));
    expect(Object.keys(NTEE_SEED_MAP).sort()).toEqual(LETTERS);
    expect(NTEE_SEED_GROUPS.filter((g) => !g.donorMatchEligible).map((g) => g.letter)).toEqual([
      'T',
    ]);
    expect(UNKNOWN_NTEE_GROUP).toBe('Z');
    expect(NTEE_MAJOR_GROUPS[UNKNOWN_NTEE_GROUP]).toBe('Unknown');
  });

  it('every weight names a real key and sits in 0..1', () => {
    for (const group of NTEE_SEED_GROUPS) {
      for (const [key, weight] of Object.entries(group.cause)) {
        expect(CAUSE_AREA_KEYS).toContain(key);
        expect(weight).toBeGreaterThan(0);
        expect(weight).toBeLessThanOrEqual(1);
      }
      for (const key of Object.keys(group.beneficiary)) {
        expect(BENEFICIARY_KEYS).toContain(`beneficiary.${key}`);
      }
      for (const key of Object.keys(group.horizon)) {
        expect(HORIZON_KEYS).toContain(`horizon.${key}`);
      }
    }
  });

  it('matches the SPEC 6.4 rows', () => {
    expect(NTEE_SEED_MAP.A.cause).toEqual({ arts_culture: 1, education: 0.3, youth: 0.3 });
    expect(NTEE_SEED_MAP.A.beneficiary).toEqual({ community: 0.6, children: 0.4 });
    expect(NTEE_SEED_MAP.A.horizon).toEqual({ build: 0.8 });
    expect(NTEE_SEED_MAP.B.cause).toEqual({ education: 1, youth: 0.6 });
    expect(NTEE_SEED_MAP.C.cause).toEqual({ environment: 1 });
    expect(NTEE_SEED_MAP.D.cause).toEqual({ animals: 1 });
    for (const letter of ['E', 'F', 'G', 'H'] as const) {
      expect(NTEE_SEED_MAP[letter].cause).toEqual({ health: 1, basic_needs: 0.4 });
      expect(NTEE_SEED_MAP[letter].beneficiary).toEqual({ adults_families: 0.6 });
      expect(NTEE_SEED_MAP[letter].horizon).toEqual({ relief: 0.6 });
    }
    for (const letter of ['I', 'R', 'W'] as const) {
      expect(NTEE_SEED_MAP[letter].cause).toEqual({ community_civic: 1 });
      expect(NTEE_SEED_MAP[letter].beneficiary).toEqual({ community: 0.8 });
      expect(NTEE_SEED_MAP[letter].horizon).toEqual({ build: 0.6 });
    }
    for (const letter of ['J', 'S'] as const) {
      expect(NTEE_SEED_MAP[letter].cause).toEqual({
        economic_opportunity: 1,
        community_civic: 0.3,
      });
      expect(NTEE_SEED_MAP[letter].beneficiary).toEqual({ adults_families: 0.7 });
      expect(NTEE_SEED_MAP[letter].horizon).toEqual({ build: 0.9 });
    }
    for (const letter of ['K', 'L', 'P'] as const) {
      expect(NTEE_SEED_MAP[letter].cause).toEqual({ basic_needs: 1 });
      expect(NTEE_SEED_MAP[letter].beneficiary).toEqual({ adults_families: 0.7 });
      expect(NTEE_SEED_MAP[letter].horizon).toEqual({ relief: 0.9 });
    }
    for (const letter of ['N', 'O'] as const) {
      expect(NTEE_SEED_MAP[letter].cause).toEqual({ youth: 1 });
      expect(NTEE_SEED_MAP[letter].beneficiary).toEqual({ children: 0.9 });
      expect(NTEE_SEED_MAP[letter].horizon).toEqual({ build: 0.6 });
    }
    for (const letter of ['M', 'Q'] as const) {
      expect(NTEE_SEED_MAP[letter].cause).toEqual({ community_civic: 0.7 });
      expect(NTEE_SEED_MAP[letter].beneficiary).toEqual({ community: 0.7 });
      expect(NTEE_SEED_MAP[letter].horizon).toEqual({ relief: 0.5 });
    }
    expect(NTEE_SEED_MAP.T.cause).toEqual({});
    expect(NTEE_SEED_MAP.X.cause).toEqual({ community_civic: 0.5, basic_needs: 0.3 });
    expect(NTEE_SEED_MAP.X.beneficiary).toEqual({ community: 0.7 });
    expect(NTEE_SEED_MAP.X.horizon).toEqual({ relief: 0.5 });
    for (const letter of ['U', 'V', 'Y', 'Z'] as const) {
      expect(NTEE_SEED_MAP[letter].cause).toEqual({ community_civic: 0.4 });
      expect(NTEE_SEED_MAP[letter].beneficiary).toEqual({ community: 0.5 });
      expect(NTEE_SEED_MAP[letter].horizon).toEqual({ build: 0.5 });
    }
  });

  it('nteeSeedGroupFor reads the first letter through irs-codes, or null', () => {
    expect(nteeMajorGroup('A6E')).toBe('A');
    expect(nteeSeedGroupFor('A6E')?.letter).toBe('A');
    expect(nteeSeedGroupFor('  p20 ')?.letter).toBe('P');
    expect(nteeSeedGroupFor('B25')?.letter).toBe('B');
    for (const code of ['', '   ', '123', '9', null, undefined]) {
      expect(nteeSeedGroupFor(code), String(code)).toBeNull();
      expect(nteeSeedGroupOrUnknown(code).letter, String(code)).toBe('Z');
    }
    expect(nteeSeedGroupOrUnknown('T20').letter).toBe('T');
  });
});

describe('seedVectorFromNtee', () => {
  it('seeds every letter in the table', () => {
    for (const group of NTEE_SEED_GROUPS) {
      const v = seedVectorFromNtee(`${group.letter}20`, 250_000);
      expect(Object.keys(v)).toEqual([...DIMENSION_KEYS]);
      for (const key of CAUSE_DIMENSION_KEYS) {
        const bare = key.slice('cause.'.length) as keyof typeof group.cause;
        expect(v[key], `${group.letter} ${key}`).toBe(group.cause[bare] ?? 0);
      }
      for (const key of BENEFICIARY_KEYS) {
        const bare = key.slice('beneficiary.'.length) as keyof typeof group.beneficiary;
        expect(v[key], `${group.letter} ${key}`).toBe(group.beneficiary[bare] ?? 0);
      }
      for (const key of HORIZON_KEYS) {
        const bare = key.slice('horizon.'.length) as keyof typeof group.horizon;
        expect(v[key], `${group.letter} ${key}`).toBe(group.horizon[bare] ?? 0);
      }
      expect(v['giving.money']).toBe(1);
      expect(v['giving.time']).toBe(0.5);
      expect(v['giving.events']).toBe(0.5);
      expect(v['size.small']).toBe(1);
      expect(v['size.established']).toBe(0);
      for (const value of Object.values(v)) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
    }
  });

  it('a blank or unrecognized code takes the Z row, so the organization still has a vector', () => {
    const z = seedVectorFromNtee('Z', null);
    for (const code of [null, undefined, '', '7', '???']) {
      expect(seedVectorFromNtee(code, null), String(code)).toEqual(z);
    }
    expect(z['cause.community_civic']).toBe(0.4);
    expect(z['beneficiary.community']).toBe(0.5);
    expect(z['horizon.build']).toBe(0.5);
    expect(z['giving.money']).toBe(1);
    expect(z['size.small']).toBe(0.5);
    expect(z['size.established']).toBe(0.5);
  });

  it('an organization with no NTEE code can clear featured_min_score for a civic-minded donor', () => {
    const donor = makeDonor({
      vector: vector({
        'cause.community_civic': 1,
        'beneficiary.community': 1,
        'giving.money': 1,
        'horizon.build': 1,
        'size.small': 0.5,
        'size.established': 0.5,
      }),
    });
    const org = makeOrg({ vector: seedVectorFromNtee(null, null) });
    expect(scoreOrganization(donor, org)).toBeGreaterThan(
      DEFAULT_MATCH_SETTINGS.featured_min_score,
    );
  });

  it('sizes from revenue: small under $1M, established at or over, 0.5 each when unknown', () => {
    expect(ESTABLISHED_REVENUE_THRESHOLD).toBe(1_000_000);
    expect(sizeFromRevenue(null)).toEqual({ 'size.small': 0.5, 'size.established': 0.5 });
    expect(sizeFromRevenue(undefined)).toEqual({ 'size.small': 0.5, 'size.established': 0.5 });
    expect(sizeFromRevenue(Number.NaN)).toEqual({ 'size.small': 0.5, 'size.established': 0.5 });
    expect(sizeFromRevenue(0)).toEqual({ 'size.small': 1, 'size.established': 0 });
    expect(sizeFromRevenue(999_999)).toEqual({ 'size.small': 1, 'size.established': 0 });
    expect(sizeFromRevenue(1_000_000)).toEqual({ 'size.small': 0, 'size.established': 1 });
    expect(seedVectorFromNtee('A', 3_000_000)['size.established']).toBe(1);
    expect(seedVectorFromNtee('A', 200_000)['size.small']).toBe(1);
  });

  it('sizes from the filing requirement code when revenue is missing', () => {
    const small = { 'size.small': 1, 'size.established': 0 };
    const unknown = { 'size.small': 0.5, 'size.established': 0.5 };
    expect(sizeFromFilingRequirement(FORM_990N_FILING_REQ_CODE)).toEqual(small);
    expect(sizeFromFilingRequirement(' 02 ')).toEqual(small);
    expect(sizeFromFilingRequirement('01')).toEqual(unknown);
    expect(sizeFromFilingRequirement(null)).toEqual(unknown);
    expect(seedSize(null, '02')).toEqual(small);
    expect(seedSize(2_000_000, '02')).toEqual({ 'size.small': 0, 'size.established': 1 });
    expect(seedSize(null)).toEqual(unknown);
    expect(seedVectorFromNtee('A', null, '02')['size.small']).toBe(1);
    expect(seedVectorFromNtee('A', null)['size.small']).toBe(0.5);
  });
});

describe('causeAreasFromNtee', () => {
  it('lists every cause at or above the cutoff, or the strongest one when none reaches it', () => {
    expect(CAUSE_AREA_MIN_WEIGHT).toBe(0.5);
    expect(causeAreasFromNtee('A51')).toEqual(['arts_culture']);
    expect(causeAreasFromNtee('B')).toEqual(['education', 'youth']);
    expect(causeAreasFromNtee('E')).toEqual(['health']);
    expect(causeAreasFromNtee('X')).toEqual(['community_civic']);
    for (const code of ['U', 'V', 'Y']) {
      expect(causeAreasFromNtee(code), String(code)).toEqual(['community_civic']);
    }
    expect(causeAreasFromNtee('T')).toEqual([]);
  });

  it('lists no cause area for a blank, unrecognized or Z (unknown) code', () => {
    for (const code of ['Z', 'Z99', null, '', '9', undefined]) {
      expect(causeAreasFromNtee(code), String(code)).toEqual([]);
    }
  });

  it('gives every eligible letter except Z at least one cause area', () => {
    for (const group of NTEE_SEED_GROUPS) {
      if (!group.donorMatchEligible || group.letter === 'Z') continue;
      expect(causeAreasFromNtee(group.letter).length, group.letter).toBeGreaterThan(0);
    }
  });
});

describe('isGrantmakerNtee', () => {
  it('is true for major group T only', () => {
    expect(isGrantmakerNtee('T20')).toBe(true);
    expect(isGrantmakerNtee('t')).toBe(true);
    expect(isGrantmakerNtee('A')).toBe(false);
    expect(isGrantmakerNtee(null)).toBe(false);
  });
});

describe('founding partner vectors', () => {
  it('are keyed by EIN digits and complete', () => {
    expect(NEW_WEST_SYMPHONY_EIN).toMatch(/^[0-9]{9}$/);
    expect(STARTUP_VENTURA_EIN).toBe('392204612');
    expect(SERRA_CROSS_CONSERVANCY_EIN).toBe('208615264');
    expect(Object.keys(FOUNDING_PARTNER_VECTORS).sort()).toEqual(
      [NEW_WEST_SYMPHONY_EIN, STARTUP_VENTURA_EIN, SERRA_CROSS_CONSERVANCY_EIN].sort(),
    );
    for (const v of Object.values(FOUNDING_PARTNER_VECTORS)) {
      expect(Object.keys(v).sort()).toEqual([...DIMENSION_KEYS].sort());
    }
  });

  it('New West Symphony matches SPEC 6.4 and is established from its IRS revenue', () => {
    const v = FOUNDING_PARTNER_VECTORS[NEW_WEST_SYMPHONY_EIN];
    expect(v['cause.arts_culture']).toBe(1);
    expect(v['cause.education']).toBe(0.7);
    expect(v['cause.youth']).toBe(0.7);
    expect(v['cause.community_civic']).toBe(0.3);
    expect(v['beneficiary.children']).toBe(0.6);
    expect(v['beneficiary.community']).toBe(0.7);
    expect(v['giving.events']).toBe(1);
    expect(v['giving.money']).toBe(1);
    expect(v['giving.time']).toBe(0.4);
    expect(v['horizon.build']).toBe(0.8);
    expect(v['horizon.relief']).toBe(0.1);
    expect(NEW_WEST_SYMPHONY_REVENUE_AMOUNT).toBeGreaterThanOrEqual(ESTABLISHED_REVENUE_THRESHOLD);
    expect(v['size.established']).toBe(1);
    expect(v['size.small']).toBe(0);
  });

  it('Startup Ventura matches SPEC 6.4 and is small as a Form 990-N filer', () => {
    const v = FOUNDING_PARTNER_VECTORS[STARTUP_VENTURA_EIN];
    expect(v['cause.economic_opportunity']).toBe(1);
    expect(v['cause.education']).toBe(0.6);
    expect(v['cause.youth']).toBe(0.4);
    expect(v['cause.community_civic']).toBe(0.5);
    expect(v['beneficiary.adults_families']).toBe(0.8);
    expect(v['beneficiary.community']).toBe(0.6);
    expect(v['giving.money']).toBe(1);
    expect(v['giving.time']).toBe(0.7);
    expect(v['giving.events']).toBe(0.7);
    expect(v['horizon.build']).toBe(1);
    expect(v['horizon.relief']).toBe(0.1);
    expect(STARTUP_VENTURA_REVENUE_AMOUNT).toBeNull();
    expect(STARTUP_VENTURA_FILING_REQ_CODE).toBe(FORM_990N_FILING_REQ_CODE);
    expect(v['size.small']).toBe(1);
    expect(v['size.established']).toBe(0);
  });

  it('Serra Cross Conservancy is its IRS seed: NTEE A80, revenue 0, a Form 990-N filer', () => {
    const v = FOUNDING_PARTNER_VECTORS[SERRA_CROSS_CONSERVANCY_EIN];
    expect(v).toEqual(seedVectorFromNtee('A80', 0, '02'));
    expect(v['cause.arts_culture']).toBe(1);
    expect(v['cause.education']).toBe(0.3);
    expect(v['cause.youth']).toBe(0.3);
    expect(v['beneficiary.community']).toBe(0.6);
    expect(v['beneficiary.children']).toBe(0.4);
    expect(v['horizon.build']).toBe(0.8);
    expect(v['size.small']).toBe(1);
    expect(v['size.established']).toBe(0);
    expect(causeAreasFromNtee('A80')).toEqual(['arts_culture']);
  });

  it('equal the match_vector jsonb the seed script writes in supabase/seed.sql', () => {
    const seedSql = readFileSync(SEED_SQL_PATH, 'utf8');
    for (const ein of [NEW_WEST_SYMPHONY_EIN, STARTUP_VENTURA_EIN, SERRA_CROSS_CONSERVANCY_EIN]) {
      const start = seedSql.indexOf(`'${ein}'`);
      expect(start, ein).toBeGreaterThan(-1);
      const open = seedSql.indexOf("'{", start);
      const close = seedSql.indexOf("}'::jsonb", open);
      expect(open, `${ein} match_vector`).toBeGreaterThan(start);
      expect(close, `${ein} match_vector`).toBeGreaterThan(open);
      const stored: unknown = JSON.parse(seedSql.slice(open + 1, close + 1));
      expect(stored, ein).toEqual(FOUNDING_PARTNER_VECTORS[ein]);
    }
    const newWestRow = seedSql.slice(
      seedSql.indexOf(`'${NEW_WEST_SYMPHONY_EIN}'`),
      seedSql.indexOf(`'${STARTUP_VENTURA_EIN}'`),
    );
    expect(newWestRow).toContain(`  ${NEW_WEST_SYMPHONY_REVENUE_AMOUNT},`);
  });
});

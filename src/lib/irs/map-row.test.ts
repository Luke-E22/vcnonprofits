import { describe, expect, it } from 'vitest';
import { ADMIN_ONLY_NEWS_COLUMNS, ADMIN_ONLY_ORGANIZATION_COLUMNS } from '@/lib/supabase/types';
import { classifyRow } from './county-filter';
import {
  IRS_FIRST_INSERT_COLUMNS,
  IRS_REFRESH_COLUMNS,
  isDonorMatchEligible,
  refreshFields,
  rowToOrganization,
} from './map-row';
import type { BmfRow } from './parse-bmf';

const FILE_DATE = new Date('2026-10-27T00:00:00.000Z');

/** EIN 770406042 as the October 2026 eo_ca.csv has it. */
const NEW_WEST_SYMPHONY: BmfRow = {
  EIN: '770406042',
  NAME: 'NEW WEST SYMPHONY ASSOCIATION',
  ICO: '',
  STREET: '2100 E THOUSAND OAKS BLVD STE D',
  CITY: 'THOUSAND OAKS',
  STATE: 'CA',
  ZIP: '91362-2914',
  GROUP: '0000',
  SUBSECTION: '03',
  AFFILIATION: '3',
  CLASSIFICATION: '1000',
  RULING: '199601',
  DEDUCTIBILITY: '1',
  FOUNDATION: '16',
  ACTIVITY: '995090000',
  ORGANIZATION: '1',
  STATUS: '01',
  TAX_PERIOD: '202412',
  ASSET_CD: '5',
  INCOME_CD: '6',
  FILING_REQ_CD: '01',
  PF_FILING_REQ_CD: '0',
  ACCT_PD: '12',
  ASSET_AMT: '677180',
  INCOME_AMT: '1917653',
  REVENUE_AMT: '1916153',
  NTEE_CD: 'A680',
  SORT_NAME: '',
};

/** EIN 392204612 as the October 2026 eo_ca.csv has it. */
const STARTUP_VENTURA: BmfRow = {
  EIN: '392204612',
  NAME: 'STARTUP VENTURA',
  ICO: '',
  STREET: '101 N ASHWOOD AVE APT 1012',
  CITY: 'VENTURA',
  STATE: 'CA',
  ZIP: '93003-1857',
  GROUP: '0000',
  SUBSECTION: '03',
  AFFILIATION: '3',
  CLASSIFICATION: '2000',
  RULING: '202507',
  DEDUCTIBILITY: '1',
  FOUNDATION: '15',
  ACTIVITY: '000000000',
  ORGANIZATION: '1',
  STATUS: '01',
  TAX_PERIOD: '202606',
  ASSET_CD: '0',
  INCOME_CD: '0',
  FILING_REQ_CD: '02',
  PF_FILING_REQ_CD: '0',
  ACCT_PD: '06',
  ASSET_AMT: '0',
  INCOME_AMT: '0',
  REVENUE_AMT: '0',
  NTEE_CD: 'S20',
  SORT_NAME: '',
};

describe('rowToOrganization', () => {
  it('maps New West Symphony Association', () => {
    const org = rowToOrganization(NEW_WEST_SYMPHONY, classifyRow(NEW_WEST_SYMPHONY), FILE_DATE);
    expect(org).toEqual({
      ein: '770406042',
      slug: 'new-west-symphony-association-thousand-oaks',
      name: 'New West Symphony Association',
      sort_name: null,
      street: '2100 E Thousand Oaks Blvd Ste D',
      city: 'Thousand Oaks',
      state: 'CA',
      zip: '91362-2914',
      city_normalized: 'Thousand Oaks',
      ntee_code: 'A680',
      subsection: '03',
      foundation_code: '16',
      revenue_amount: 1916153,
      revenue_band: '$1M to $5M',
      ruling_year: 1996,
      irs_status: 'active',
      donor_match_eligible: true,
      source: 'irs_bmf',
      irs_last_seen_at: '2026-10-27T00:00:00.000Z',
    });
    expect(org.cause_areas).toBeUndefined();
    expect(org.match_vector).toBeUndefined();
  });

  it('maps Startup Ventura with the reported zero and the 990-N small organization band', () => {
    const org = rowToOrganization(STARTUP_VENTURA, classifyRow(STARTUP_VENTURA), '2026-10-27');
    expect(org).toEqual({
      ein: '392204612',
      slug: 'startup-ventura-ventura',
      name: 'Startup Ventura',
      sort_name: null,
      street: '101 N Ashwood Ave Apt 1012',
      city: 'Ventura',
      state: 'CA',
      zip: '93003-1857',
      city_normalized: 'Ventura',
      ntee_code: 'S20',
      subsection: '03',
      foundation_code: '15',
      revenue_amount: 0,
      revenue_band: 'Small organization',
      ruling_year: 2025,
      irs_status: 'active',
      donor_match_eligible: true,
      source: 'irs_bmf',
      irs_last_seen_at: '2026-10-27T00:00:00.000Z',
    });
  });

  it('never sets the member-editable columns cities_served, countywide, cause_areas or match_vector', () => {
    const org = rowToOrganization(STARTUP_VENTURA, classifyRow(STARTUP_VENTURA), FILE_DATE);
    expect(org).not.toHaveProperty('cities_served');
    expect(org).not.toHaveProperty('countywide');
    expect(org).not.toHaveProperty('cause_areas');
    expect(org).not.toHaveProperty('match_vector');
    expect(Object.keys(org).sort()).toEqual(
      [...IRS_REFRESH_COLUMNS, 'slug', 'donor_match_eligible'].sort(),
    );
  });

  it('uses the raw city for the slug when the city is not a county place', () => {
    const misspelled: BmfRow = { ...STARTUP_VENTURA, CITY: 'OXANRD', ZIP: '93030' };
    const org = rowToOrganization(misspelled, classifyRow(misspelled), FILE_DATE);
    expect(org.city_normalized).toBeNull();
    expect(org.city).toBe('Oxanrd');
    expect(org.slug).toBe('startup-ventura-oxanrd');
  });

  it('stores the postal place as city_normalized and uses it in the slug', () => {
    const newbury: BmfRow = { ...STARTUP_VENTURA, CITY: 'NEWBURY PARK', ZIP: '91320' };
    const org = rowToOrganization(newbury, classifyRow(newbury), FILE_DATE);
    expect(org.city_normalized).toBe('Newbury Park (Thousand Oaks)');
    expect(org.slug).toBe('startup-ventura-newbury-park-thousand-oaks');
  });

  it('stores a blank revenue field as null and a reported zero as zero', () => {
    const blank: BmfRow = { ...NEW_WEST_SYMPHONY, REVENUE_AMT: '' };
    const org = rowToOrganization(blank, classifyRow(blank), FILE_DATE);
    expect(org.revenue_amount).toBeNull();
    expect(org.revenue_band).toBeNull();
    const zero: BmfRow = { ...NEW_WEST_SYMPHONY, REVENUE_AMT: '0' };
    expect(rowToOrganization(zero, classifyRow(zero), FILE_DATE).revenue_amount).toBe(0);
    const small: BmfRow = { ...STARTUP_VENTURA, REVENUE_AMT: '3327' };
    const smallOrg = rowToOrganization(small, classifyRow(small), FILE_DATE);
    expect(smallOrg.revenue_amount).toBe(3327);
    expect(smallOrg.revenue_band).toBe('Small organization');
  });

  it('stores empty fields as null and a sort name when present', () => {
    const withSort: BmfRow = {
      ...STARTUP_VENTURA,
      SORT_NAME: 'SV INCUBATOR',
      NTEE_CD: '',
      RULING: '',
    };
    const org = rowToOrganization(withSort, classifyRow(withSort), FILE_DATE);
    expect(org.sort_name).toBe('SV Incubator');
    expect(org.ntee_code).toBeNull();
    expect(org.ruling_year).toBeNull();
    expect(org.donor_match_eligible).toBe(true);
  });

  it('turns donor_match_eligible off for private foundations', () => {
    const pf: BmfRow = { ...NEW_WEST_SYMPHONY, FOUNDATION: '04' };
    expect(rowToOrganization(pf, classifyRow(pf), FILE_DATE).donor_match_eligible).toBe(false);
  });

  it('turns donor_match_eligible off for subsections other than 03', () => {
    const c4: BmfRow = { ...NEW_WEST_SYMPHONY, SUBSECTION: '04', FOUNDATION: '00' };
    expect(rowToOrganization(c4, classifyRow(c4), FILE_DATE).donor_match_eligible).toBe(false);
  });

  it('turns donor_match_eligible off for NTEE major group T', () => {
    const grantmaker: BmfRow = { ...NEW_WEST_SYMPHONY, NTEE_CD: 'T31' };
    const org = rowToOrganization(grantmaker, classifyRow(grantmaker), FILE_DATE);
    expect(org.donor_match_eligible).toBe(false);
  });

  it('maps a non-active status to revoked and leaves donor_match_eligible to the codes', () => {
    // Donor Match leaves out every organization that is not active (SPEC 6.6), so the flag does
    // not repeat the status: when a later file lists the organization as active again, it is back
    // in Donor Match without an admin.
    const trust: BmfRow = { ...NEW_WEST_SYMPHONY, STATUS: '12' };
    const org = rowToOrganization(trust, classifyRow(trust), FILE_DATE);
    expect(org.irs_status).toBe('revoked');
    expect(org.donor_match_eligible).toBe(true);
    const blank: BmfRow = { ...NEW_WEST_SYMPHONY, STATUS: '' };
    const unknown = rowToOrganization(blank, classifyRow(blank), FILE_DATE);
    expect(unknown.irs_status).toBe('unknown');
    expect(unknown.donor_match_eligible).toBe(true);
  });

  it('rejects an unreadable file date', () => {
    expect(() =>
      rowToOrganization(STARTUP_VENTURA, classifyRow(STARTUP_VENTURA), 'not a date'),
    ).toThrow(/valid file date/);
  });
});

describe('refresh contract', () => {
  it('splits every mapped column between the refresh and the first insert', () => {
    const overlap = IRS_REFRESH_COLUMNS.filter((column) =>
      (IRS_FIRST_INSERT_COLUMNS as readonly string[]).includes(column),
    );
    expect(overlap).toEqual([]);
    for (const column of ['cities_served', 'countywide', 'mission', 'website', 'donate_url']) {
      expect(IRS_REFRESH_COLUMNS).not.toContain(column);
    }
  });

  it('never writes the admin-only columns, so an admin hide or merge survives the refresh', () => {
    const adminOnly = [...ADMIN_ONLY_ORGANIZATION_COLUMNS, ...ADMIN_ONLY_NEWS_COLUMNS];
    expect(adminOnly).toEqual(['admin_hidden', 'merged_into', 'moderated']);
    for (const column of adminOnly) {
      expect(IRS_REFRESH_COLUMNS).not.toContain(column);
      expect(IRS_FIRST_INSERT_COLUMNS).not.toContain(column);
    }
    const org = rowToOrganization(NEW_WEST_SYMPHONY, classifyRow(NEW_WEST_SYMPHONY), FILE_DATE);
    const refresh = refreshFields({ ...org, cause_areas: ['arts_culture'], match_vector: {} });
    for (const column of adminOnly) {
      expect(org).not.toHaveProperty(column);
      expect(refresh).not.toHaveProperty(column);
    }
  });

  it('picks only the refresh columns from a mapped row', () => {
    const org = rowToOrganization(NEW_WEST_SYMPHONY, classifyRow(NEW_WEST_SYMPHONY), FILE_DATE);
    const refresh = refreshFields({ ...org, cause_areas: ['arts_culture'], match_vector: {} });
    expect(Object.keys(refresh).sort()).toEqual([...IRS_REFRESH_COLUMNS].sort());
    expect(refresh).not.toHaveProperty('slug');
    expect(refresh).not.toHaveProperty('donor_match_eligible');
    expect(refresh).not.toHaveProperty('cause_areas');
    expect(refresh).not.toHaveProperty('match_vector');
    expect(refresh.ein).toBe('770406042');
    expect(refresh.irs_last_seen_at).toBe('2026-10-27T00:00:00.000Z');
  });
});

describe('isDonorMatchEligible', () => {
  it('needs a charity, no private foundation code and no grantmaking NTEE, whatever the status', () => {
    const base = { subsection: '03', foundation_code: '15', ntee_code: 'B20' };
    expect(isDonorMatchEligible(base)).toBe(true);
    expect(isDonorMatchEligible({ ...base, subsection: '06' })).toBe(false);
    expect(isDonorMatchEligible({ ...base, foundation_code: '02' })).toBe(false);
    expect(isDonorMatchEligible({ ...base, ntee_code: 'T20' })).toBe(false);
    expect(isDonorMatchEligible({ ...base, ntee_code: null })).toBe(true);
    // The status is not an input: an object that carries one is judged on its codes alone.
    const revoked = { ...base, irs_status: 'revoked' };
    expect(isDonorMatchEligible(revoked)).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { CITIES, POSTAL_PLACE_NAMES } from '@/data/cities';
import { classifyRow, type ClassifiableRow } from './county-filter';

function row(city: string, zip: string, state = 'CA'): ClassifiableRow {
  return { CITY: city, STATE: state, ZIP: zip };
}

/** A ZIP on the county list for each incorporated city, as the October 2026 BMF uses them. */
const CITY_ZIPS: Record<(typeof CITIES)[number], string> = {
  Camarillo: '93010-1234',
  Fillmore: '93015',
  Moorpark: '93021',
  Ojai: '93023',
  Oxnard: '93030',
  'Port Hueneme': '93041',
  'Santa Paula': '93060',
  'Simi Valley': '93065',
  'Thousand Oaks': '91360',
  Ventura: '93003-1857',
};

/** A ZIP the BMF uses with each postal name. Some are shared ZIPs; only Westlake Village reviews. */
const POSTAL_ZIPS: Record<string, string> = {
  'WESTLAKE VLG': '91361-1234',
  'SANTA ROSA VA': '93012-0000',
  'SANTA ROSA VALLEY': '93012-0000',
  'POINT MUGU': '93042-0000',
  'PT MUGU': '93042-0000',
  'PT MUGU NAWC': '93042-0000',
  'NEWBURY PARK': '91320',
  'OAK PARK': '91377',
  'OAK VIEW': '93022',
  'MEINERS OAKS': '93023',
  PIRU: '93040',
  SOMIS: '93066',
  'CASA CONEJO': '91320',
  'EL RIO': '93036',
  SATICOY: '93004',
  'LAKE SHERWOOD': '91361',
  'WESTLAKE VILLAGE': '91361',
  'BELL CANYON': '91307',
  'SAN BUENAVENTURA': '93001',
};

describe('classifyRow', () => {
  it.each(CITIES)('keeps %s with a county ZIP and no review', (city) => {
    const result = classifyRow(row(city.toUpperCase(), CITY_ZIPS[city]));
    expect(result).toMatchObject({
      keep: true,
      matchedBy: 'both',
      review: false,
      reviewReason: null,
      cityNormalized: city,
    });
    expect(result.zip5).toBe(CITY_ZIPS[city].slice(0, 5));
  });

  it.each(Object.keys(POSTAL_PLACE_NAMES))('maps the postal name %s', (postal) => {
    const zip = POSTAL_ZIPS[postal];
    expect(zip, `add a ZIP for ${postal} to the test`).toBeDefined();
    const expected = POSTAL_PLACE_NAMES[postal];
    const result = classifyRow(row(postal, zip));
    expect(result.keep).toBe(true);
    expect(result.matchedBy).toBe('both');
    expect(result.cityNormalized).toBe(expected);
    expect(result.review).toBe(expected === 'Westlake Village');
  });

  it('accepts mixed case and extra spaces in the city and state', () => {
    const result = classifyRow(row('  thousand   oaks ', '91360', ' ca '));
    expect(result.cityNormalized).toBe('Thousand Oaks');
    expect(result.keep).toBe(true);
  });

  it('reads the USPS abbreviation WESTLAKE VLG as Westlake Village and reviews it', () => {
    const result = classifyRow(row('WESTLAKE VLG', '91361-1234'));
    expect(result.keep).toBe(true);
    expect(result.cityNormalized).toBe('Westlake Village');
    expect(result.review).toBe(true);
    expect(result.reviewReason).toBe('Westlake Village straddles the Los Angeles County line');
  });

  it('always sends Westlake Village to review, even on a plain county ZIP', () => {
    const result = classifyRow(row('WESTLAKE VILLAGE', '91320'));
    expect(result.keep).toBe(true);
    expect(result.review).toBe(true);
    expect(result.reviewReason).toContain('Westlake Village');
    expect(result.reviewReason).not.toContain('SPEC');
  });

  it('reads Santa Rosa Valley and Point Mugu as county places', () => {
    expect(classifyRow(row('SANTA ROSA VA', '93012-0000')).cityNormalized).toBe(
      'Santa Rosa Valley',
    );
    expect(classifyRow(row('PT MUGU NAWC', '93042-0000')).cityNormalized).toBe('Point Mugu');
    expect(classifyRow(row('POINT MUGU', '93042'))).toMatchObject({
      keep: true,
      matchedBy: 'both',
      review: false,
    });
  });

  it('keeps a ZIP-only match on a listed ZIP but sends it to review', () => {
    const result = classifyRow(row('OXANRD', '93030-0000'));
    expect(result).toMatchObject({
      keep: true,
      matchedBy: 'zip',
      review: true,
      cityNormalized: null,
    });
    expect(result.reviewReason).toBe('ZIP 93030 matched but city OXANRD is not a county place');
  });

  it('keeps a city-only match with a non-county ZIP but sends it to review', () => {
    const result = classifyRow(row('OXNARD', '90210'));
    expect(result).toMatchObject({ keep: true, matchedBy: 'city', review: true });
    expect(result.reviewReason).toContain('ZIP 90210 is not on the county ZIP list');
  });

  it('keeps a city match with no ZIP at all but sends it to review', () => {
    const result = classifyRow(row('OXNARD', ''));
    expect(result).toMatchObject({ keep: true, matchedBy: 'city', review: true, zip5: null });
    expect(result.reviewReason).toContain('no five-digit ZIP');
  });

  it('keeps a county city on a shared ZIP as a plain match with no review', () => {
    expect(classifyRow(row('THOUSAND OAKS', '91362-2914'))).toMatchObject({
      keep: true,
      matchedBy: 'both',
      review: false,
      reviewReason: null,
      cityNormalized: 'Thousand Oaks',
    });
    expect(classifyRow(row('BELL CANYON', '91307'))).toMatchObject({
      keep: true,
      matchedBy: 'both',
      review: false,
    });
  });

  it('reviews but does not keep a row whose only county link is a shared ZIP', () => {
    const malibu = classifyRow(row('MALIBU', '90265'));
    expect(malibu).toMatchObject({
      keep: false,
      matchedBy: 'zip',
      review: true,
      cityNormalized: null,
      zip5: '90265',
    });
    expect(malibu.reviewReason).toBe(
      'ZIP 90265 straddles the county line with Los Angeles County (31 percent of its land is in Ventura County) and city MALIBU is not a county place',
    );
    expect(classifyRow(row('CHATSWORTH', '91311-1234'))).toMatchObject({
      keep: false,
      review: true,
    });
    expect(classifyRow(row('CARPINTERIA', '93013'))).toMatchObject({ keep: false, review: true });
    expect(classifyRow(row('', '93252')).reviewReason).toContain(
      'city (blank) is not a county place',
    );
  });

  it('drops Santa Barbara and Agoura Hills rows', () => {
    expect(classifyRow(row('SANTA BARBARA', '93101-1234')).keep).toBe(false);
    expect(classifyRow(row('AGOURA HILLS', '91301')).keep).toBe(false);
    expect(classifyRow(row('CARPINTERIA', '93014')).keep).toBe(false);
    expect(classifyRow(row('SUMMERLAND', '93067')).keep).toBe(false);
    expect(classifyRow(row('SANTA BARBARA', '93101-1234')).review).toBe(false);
  });

  it('drops non-CA rows even with a county city or ZIP', () => {
    expect(classifyRow(row('VENTURA', '93003', 'NV'))).toEqual({
      keep: false,
      matchedBy: 'none',
      review: false,
      reviewReason: null,
      cityNormalized: null,
      zip5: '93003',
    });
    expect(classifyRow(row('OXNARD', '93030', '')).keep).toBe(false);
  });

  it('drops rows with neither a county city nor a county ZIP', () => {
    const result = classifyRow(row('BAKERSFIELD', '93301'));
    expect(result.keep).toBe(false);
    expect(result.matchedBy).toBe('none');
    expect(result.review).toBe(false);
  });

  it('writes review reasons without internal references or em dashes', () => {
    for (const r of [row('MALIBU', '90265'), row('WESTLAKE VILLAGE', '91361'), row('OXNARD', '')]) {
      const reason = classifyRow(r).reviewReason ?? '';
      expect(reason).not.toContain('SPEC');
      expect(reason).not.toContain(String.fromCharCode(0x2014));
    }
  });
});

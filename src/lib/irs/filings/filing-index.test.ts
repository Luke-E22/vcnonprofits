import { describe, expect, it } from 'vitest';
import { filingIndexUrl, latestFilings, parseFilingIndex } from './filing-index';
import type { FilingRef } from './types';

const HEADER =
  'RETURN_ID,FILING_TYPE,EIN,TAX_PERIOD,SUB_DATE,TAXPAYER_NAME,RETURN_TYPE,DLN,OBJECT_ID,XML_BATCH_ID';
const WANTED = new Set(['123456789', '012345678']);

function row(overrides: {
  ein?: string;
  period?: string;
  name?: string;
  type?: string;
  object?: string;
  batch?: string;
}): string {
  const {
    ein = '123456789',
    period = '202312',
    name = 'EXAMPLE FOOD PANTRY',
    type = '990',
    object = '202400019349300918',
    batch = '2024_TEOS_XML_01A',
  } = overrides;
  return `10000001,EFILE,${ein},${period},2024,${name},${type},93493001000014,${object},${batch}`;
}

function index(...rows: string[]): string {
  return [HEADER, ...rows, ''].join('\r\n');
}

describe('filingIndexUrl', () => {
  it('points at the year folder', () => {
    expect(filingIndexUrl(2025)).toBe(
      'https://apps.irs.gov/pub/epostcard/990/xml/2025/index_2025.csv',
    );
  });
});

describe('parseFilingIndex', () => {
  it('returns a ref for a wanted row, without the line ending in the last column', () => {
    expect(parseFilingIndex(index(row({})), 2024, WANTED)).toEqual([
      {
        ein: '123456789',
        form: '990',
        taxPeriod: '202312',
        objectId: '202400019349300918',
        batchId: '2024_TEOS_XML_01A',
        indexYear: 2024,
      },
    ]);
  });

  it('skips the rows nobody asked for', () => {
    const refs = parseFilingIndex(index(row({ ein: '999999999' }), row({})), 2024, WANTED);
    expect(refs.map((ref) => ref.ein)).toEqual(['123456789']);
  });

  it('maps the three return types we read and ignores the rest', () => {
    const csv = index(
      row({ type: '990' }),
      row({ type: '990EZ' }),
      row({ type: '990PF' }),
      row({ type: '990T' }),
      row({ type: 'constructor' }),
    );
    expect(parseFilingIndex(csv, 2024, WANTED).map((ref) => ref.form)).toEqual([
      '990',
      '990-EZ',
      '990-PF',
    ]);
  });

  it('pads an EIN that lost its leading zeros', () => {
    const refs = parseFilingIndex(index(row({ ein: '12345678' })), 2024, WANTED);
    expect(refs.map((ref) => ref.ein)).toEqual(['012345678']);
  });

  it('keeps the batch spelling the index uses', () => {
    const refs = parseFilingIndex(index(row({ batch: '2024_TEOS_XML_04a' })), 2024, WANTED);
    expect(refs[0].batchId).toBe('2024_TEOS_XML_04a');
  });

  it('reads the columns after a name with commas in it', () => {
    const csv = index(
      row({ name: 'FRIENDS OF THE LIBRARY, INC' }),
      row({ name: '"HOPE, HEALTH, AND HOUSING, INC"' }),
    );
    const refs = parseFilingIndex(csv, 2024, WANTED);
    expect(refs).toHaveLength(2);
    for (const ref of refs) {
      expect(ref).toMatchObject({
        form: '990',
        objectId: '202400019349300918',
        batchId: '2024_TEOS_XML_01A',
      });
    }
  });

  it('copes with LF endings, a byte order mark, blank lines and no final newline', () => {
    const bom = String.fromCharCode(0xfeff);
    const csv = `${bom}${HEADER}\n\n${row({})}\n${row({ object: '202400019349300919' })}`;
    const refs = parseFilingIndex(csv, 2024, WANTED);
    expect(refs.map((ref) => ref.objectId)).toEqual(['202400019349300918', '202400019349300919']);
  });

  it('drops a wanted row it cannot trust', () => {
    const csv = index(
      row({ period: '2023' }),
      row({ object: '' }),
      row({ object: '../../etc/passwd' }),
      row({ batch: '' }),
      row({ batch: '../other' }),
      '10000001,EFILE,123456789,202312',
    );
    expect(parseFilingIndex(csv, 2024, WANTED)).toEqual([]);
  });

  it('returns nothing for a header with no rows', () => {
    expect(parseFilingIndex(HEADER, 2024, WANTED)).toEqual([]);
  });

  it('throws when the columns are not the ones we read, rather than finding nothing', () => {
    const csv = `EIN,TAX_PERIOD,OBJECT_ID\r\n${row({})}\r\n`;
    expect(() => parseFilingIndex(csv, 2024, WANTED)).toThrow(/header is not the one we read/);
    expect(() => parseFilingIndex('', 2024, WANTED)).toThrow(/header is not the one we read/);
    expect(() => parseFilingIndex('<html>Not found</html>', 2024, WANTED)).toThrow(
      /header is not the one we read/,
    );
  });

  it('copes with a 60 MB index and finds rows at both ends and the middle', () => {
    const other = `${row({ ein: '999999999', name: 'A TAXPAYER WITH A NAME THAT TAKES UP SOME ROOM' })}\r\n`;
    const half = Math.ceil((30 * 1024 * 1024) / other.length);
    const first = row({ object: '202400019349300001' });
    const middle = row({ ein: '012345678', object: '202400019349300002' });
    const last = row({ object: '202400019349300003' });
    const csv = `${HEADER}\r\n${first}\r\n${other.repeat(half)}${middle}\r\n${other.repeat(half)}${last}\r\n`;
    expect(csv.length).toBeGreaterThan(60 * 1024 * 1024);

    const refs = parseFilingIndex(csv, 2024, WANTED);
    expect(refs.map((ref) => ref.objectId)).toEqual([
      '202400019349300001',
      '202400019349300002',
      '202400019349300003',
    ]);
  });
});

describe('latestFilings', () => {
  function ref(overrides: Partial<FilingRef> = {}): FilingRef {
    return {
      ein: '123456789',
      form: '990',
      taxPeriod: '202312',
      objectId: '202400019349300918',
      batchId: '2024_TEOS_XML_01A',
      indexYear: 2024,
      ...overrides,
    };
  }

  function pickFrom(refs: FilingRef[]): FilingRef | undefined {
    const forward = latestFilings(refs).get('123456789');
    // The answer must not depend on the order of the index files.
    expect(latestFilings([...refs].reverse()).get('123456789')).toEqual(forward);
    return forward;
  }

  it('keeps one ref per EIN', () => {
    const latest = latestFilings([
      ref(),
      ref({ ein: '012345678' }),
      ref({ taxPeriod: '202212', objectId: '202330239349300000' }),
    ]);
    expect([...latest.keys()].sort()).toEqual(['012345678', '123456789']);
  });

  it('picks the newest tax period, across index years', () => {
    const older = ref({ taxPeriod: '202306', objectId: '202510239349300000', indexYear: 2025 });
    const newer = ref({ taxPeriod: '202406', objectId: '202410239349300000', indexYear: 2024 });
    expect(pickFrom([older, newer])).toEqual(newer);
  });

  it('prefers a 990 over a 990-EZ over a 990-PF in the same period', () => {
    const full = ref({ form: '990', objectId: '100000000000000001' });
    const ez = ref({ form: '990-EZ', objectId: '100000000000000002' });
    const pf = ref({ form: '990-PF', objectId: '100000000000000003' });
    expect(pickFrom([pf, ez, full])).toEqual(full);
    expect(pickFrom([pf, ez])).toEqual(ez);
  });

  it('breaks a remaining tie on the highest object id', () => {
    const original = ref({ objectId: '202400019349300918' });
    const amended = ref({ objectId: '202400019349300919' });
    expect(pickFrom([original, amended])).toEqual(amended);
  });

  it('takes the later submission, whatever the digit after the year says', () => {
    // Day 234 of 2026 and day 241 of 2026: as whole numbers the earlier one is the larger.
    const original = ref({ objectId: '202642349349300608' });
    const amended = ref({ objectId: '202612419349300001' });
    expect(pickFrom([original, amended])).toEqual(amended);
    expect(pickFrom([amended, original])).toEqual(amended);
  });

  it('compares object ids as numbers when their lengths differ', () => {
    const short = ref({ objectId: '99999' });
    const long = ref({ objectId: '100000' });
    expect(pickFrom([short, long])).toEqual(long);
  });

  it('prefers the newest index year for a return listed twice', () => {
    const earlier = ref({ indexYear: 2024, batchId: '2024_TEOS_XML_12A' });
    const later = ref({ indexYear: 2025, batchId: '2025_TEOS_XML_01A' });
    expect(pickFrom([earlier, later])).toEqual(later);
  });

  it('returns an empty map for no refs', () => {
    expect(latestFilings([]).size).toBe(0);
  });
});

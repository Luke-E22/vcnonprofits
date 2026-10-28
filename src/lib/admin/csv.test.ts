import { describe, expect, it } from 'vitest';

import {
  CSV_LINE_END,
  csvCell,
  csvDocument,
  csvFilename,
  csvResponse,
  csvRow,
  csvStream,
  isoDateInCounty,
  neutralizeFormula,
} from './csv';

async function readAll(stream: ReadableStream<Uint8Array>): Promise<string> {
  return new Response(stream).text();
}

describe('csvCell', () => {
  it('quotes every field, including plain text and numbers', () => {
    expect(csvCell('Food Share')).toBe('"Food Share"');
    expect(csvCell(42)).toBe('"42"');
  });

  it('writes null and undefined as an empty quoted field', () => {
    expect(csvCell(null)).toBe('""');
    expect(csvCell(undefined)).toBe('""');
  });

  it('writes booleans as yes and no', () => {
    expect(csvCell(true)).toBe('"yes"');
    expect(csvCell(false)).toBe('"no"');
  });

  it('doubles quotes inside a field', () => {
    expect(csvCell('The "Arts" Council')).toBe('"The ""Arts"" Council"');
  });

  it('keeps commas, CR and LF inside the quotes', () => {
    expect(csvCell('Oxnard, CA')).toBe('"Oxnard, CA"');
    expect(csvCell('line one\r\nline two')).toBe('"line one\r\nline two"');
  });

  it.each(['=', '+', '-', '@'])('prefixes a cell starting with %s with an apostrophe', (prefix) => {
    expect(csvCell(`${prefix}HYPERLINK("https://example.com")`)).toBe(
      `"'${prefix}HYPERLINK(""https://example.com"")"`,
    );
  });

  it('also neutralizes a leading tab or carriage return', () => {
    expect(neutralizeFormula('\t=1+1')).toBe("'\t=1+1");
    expect(neutralizeFormula('\r=1+1')).toBe("'\r=1+1");
  });

  it('leaves a formula character that is not first alone', () => {
    expect(csvCell('a=b')).toBe('"a=b"');
    expect(csvCell('77-0406042')).toBe('"77-0406042"');
    expect(csvCell('Arts and culture;Youth')).toBe('"Arts and culture;Youth"');
  });

  it('neutralizes a phone number written with a leading plus', () => {
    expect(csvCell('+1 805 555 0100')).toBe(`"'+1 805 555 0100"`);
  });
});

describe('csvRow and csvDocument', () => {
  it('joins cells with commas and ends each row with CRLF', () => {
    expect(CSV_LINE_END).toBe('\r\n');
    expect(csvRow(['a', null, 3])).toBe('"a","","3"\r\n');
  });

  it('writes the header first and one line per row', () => {
    const text = csvDocument(
      ['ein', 'name'],
      [
        ['77-0406042', 'New West Symphony'],
        ['39-2204612', 'Startup Ventura'],
      ],
    );
    expect(text).toBe(
      '"ein","name"\r\n"77-0406042","New West Symphony"\r\n"39-2204612","Startup Ventura"\r\n',
    );
    expect(text.split('\r\n')).toHaveLength(4);
    expect(text.replace(/\r\n/g, '')).not.toContain('\n');
  });
});

describe('csvStream', () => {
  it('streams the header then each row from an async iterator', async () => {
    async function* rows() {
      yield ['1', 'One'];
      yield ['2', '=Two'];
    }
    const text = await readAll(csvStream(['id', 'name'], rows()));
    expect(text).toBe('"id","name"\r\n"1","One"\r\n"2","\'=Two"\r\n');
  });

  it('streams rows from a plain array', async () => {
    const text = await readAll(csvStream(['id'], [['a'], ['b']]));
    expect(text).toBe('"id"\r\n"a"\r\n"b"\r\n');
  });

  it('writes only the header when there are no rows', async () => {
    expect(await readAll(csvStream(['id', 'name'], []))).toBe('"id","name"\r\n');
  });

  it('ends the stream with the iterator error instead of a short file', async () => {
    async function* rows() {
      yield ['1'];
      throw new Error('database went away');
    }
    await expect(readAll(csvStream(['id'], rows()))).rejects.toThrow('database went away');
  });
});

describe('filenames and the response', () => {
  it('dates the file in Ventura County time', () => {
    // 2026-10-29 05:00 UTC is still October 28 in California.
    expect(isoDateInCounty(new Date('2026-10-29T05:00:00Z'))).toBe('2026-10-28');
    expect(csvFilename('vcn-prospects', new Date('2026-10-28T18:00:00Z'))).toBe(
      'vcn-prospects-2026-10-28.csv',
    );
  });

  it('sends an uncached CSV attachment', () => {
    const response = csvResponse('vcn-members-2026-10-28.csv', csvStream(['id'], []));
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="vcn-members-2026-10-28.csv"',
    );
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });
});

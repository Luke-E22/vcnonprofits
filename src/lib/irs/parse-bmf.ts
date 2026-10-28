// Streaming parser for the IRS EO BMF state CSV (eo_ca.csv). Every field comes through as a
// string, exactly as the file has it after trimming; the other modules in this directory turn the
// strings into typed values.

import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { parse, type Options } from 'csv-parse';

/** The header of the IRS EO BMF CSV, in file order. */
export const BMF_COLUMNS = [
  'EIN',
  'NAME',
  'ICO',
  'STREET',
  'CITY',
  'STATE',
  'ZIP',
  'GROUP',
  'SUBSECTION',
  'AFFILIATION',
  'CLASSIFICATION',
  'RULING',
  'DEDUCTIBILITY',
  'FOUNDATION',
  'ACTIVITY',
  'ORGANIZATION',
  'STATUS',
  'TAX_PERIOD',
  'ASSET_CD',
  'INCOME_CD',
  'FILING_REQ_CD',
  'PF_FILING_REQ_CD',
  'ACCT_PD',
  'ASSET_AMT',
  'INCOME_AMT',
  'REVENUE_AMT',
  'NTEE_CD',
  'SORT_NAME',
] as const;

export type BmfColumn = (typeof BMF_COLUMNS)[number];

/** One row of the file, every header field as a string (empty when the file has no value). */
export type BmfRow = Record<BmfColumn, string>;

/** Columns the import cannot do without; a file whose header lacks one is rejected. */
const REQUIRED_COLUMNS: readonly BmfColumn[] = ['EIN', 'NAME', 'CITY', 'STATE', 'ZIP'];

/** csv-parse options: columns from the header, BOM tolerated, lenient quotes, trimmed fields. */
export const BMF_PARSE_OPTIONS: Options = {
  columns: true,
  bom: true,
  relax_quotes: true,
  trim: true,
  skip_empty_lines: true,
  relax_column_count: true,
};

/** Build a BmfRow from a parsed record, filling columns the header did not have with ''. */
export function toBmfRow(record: Record<string, unknown>): BmfRow {
  const row: Partial<Record<BmfColumn, string>> = {};
  for (const column of BMF_COLUMNS) {
    const value = record[column];
    row[column] = typeof value === 'string' ? value : value == null ? '' : String(value);
  }
  return row as BmfRow;
}

function assertRequiredColumns(record: Record<string, unknown>): void {
  const missing = REQUIRED_COLUMNS.filter((column) => !(column in record));
  if (missing.length > 0) {
    throw new Error(`The BMF file header is missing required columns: ${missing.join(', ')}`);
  }
}

/** Parse any readable CSV stream into BmfRow objects, one at a time. */
export async function* parseBmfStream(input: Readable): AsyncGenerator<BmfRow, void, undefined> {
  const parser = parse(BMF_PARSE_OPTIONS);
  input.on('error', (error) => parser.destroy(error));
  input.pipe(parser);
  let headerChecked = false;
  for await (const record of parser as AsyncIterable<Record<string, unknown>>) {
    if (!headerChecked) {
      assertRequiredColumns(record);
      headerChecked = true;
    }
    yield toBmfRow(record);
  }
}

/** Stream a BMF CSV from disk. The whole file never sits in memory. */
export function parseBmfFile(path: string): AsyncGenerator<BmfRow, void, undefined> {
  return parseBmfStream(createReadStream(path));
}

/** Parse CSV text, for tests and small fixtures. */
export function parseBmfString(csv: string): AsyncGenerator<BmfRow, void, undefined> {
  return parseBmfStream(Readable.from([csv]));
}

/** Drain an async row source into an array. For tests and small files only. */
export async function collectBmfRows(rows: AsyncIterable<BmfRow>): Promise<BmfRow[]> {
  const out: BmfRow[] = [];
  for await (const row of rows) out.push(row);
  return out;
}

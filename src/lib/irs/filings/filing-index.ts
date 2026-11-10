// The IRS index of e-filed returns: one CSV a year, up to 90 MB, listing every return in the public
// batches. We want a few thousand of those rows, so this walks the text and builds strings only for
// the rows we keep.

import { digitsEin } from '../normalize';
import type { EfileForm, FilingRef } from './types';

export const EFILE_XML_ROOT = 'https://apps.irs.gov/pub/epostcard/990/xml';

const HEADER =
  'RETURN_ID,FILING_TYPE,EIN,TAX_PERIOD,SUB_DATE,TAXPAYER_NAME,RETURN_TYPE,DLN,OBJECT_ID,XML_BATCH_ID';
const COLUMN_COUNT = HEADER.split(',').length;
const EIN_COLUMN = 2;
const TAX_PERIOD_COLUMN = 3;

const FORM_BY_RETURN_TYPE = new Map<string, EfileForm>([
  ['990', '990'],
  ['990EZ', '990-EZ'],
  ['990PF', '990-PF'],
]);

const FORM_RANK: Record<EfileForm, number> = { '990': 3, '990-EZ': 2, '990-PF': 1 };

export function filingIndexUrl(year: number): string {
  return `${EFILE_XML_ROOT}/${year}/index_${year}.csv`;
}

export function efileFormForReturnType(returnType: string): EfileForm | null {
  return FORM_BY_RETURN_TYPE.get(returnType) ?? null;
}

/** Check the header, so a changed file fails loudly, and return where the first row starts. */
function firstRowOffset(csv: string): number {
  const end = csv.indexOf('\n');
  // trim takes off a byte order mark as well.
  const header = (end < 0 ? csv : csv.slice(0, end)).trim();
  if (header !== HEADER) {
    throw new Error(`The IRS index header is not the one we read: ${header.slice(0, 200)}`);
  }
  return end < 0 ? csv.length : end + 1;
}

/** The row's EIN, without building a string for the rest of the row. */
function einInRow(csv: string, rowStart: number, rowEnd: number): string | null {
  let start = rowStart;
  let end = -1;
  for (let column = 0; column <= EIN_COLUMN; column++) {
    if (column > 0) start = end + 1;
    end = csv.indexOf(',', start);
    if (end < 0 || end >= rowEnd) return null;
  }
  return digitsEin(csv.slice(start, end));
}

/**
 * A copy that stands alone. A long substring is a view that keeps its whole source in memory for as
 * long as it lives, and these sources are files of up to 300 MB. V8 also keeps the subject of its
 * last regex match alive, so copy before matching.
 */
export function detached(text: string): string {
  return Buffer.from(text, 'utf8').toString('utf8');
}

function parseRow(row: string, ein: string, indexYear: number): FilingRef | null {
  const columns = row.trimEnd().split(',');
  if (columns.length < COLUMN_COUNT) return null;
  // The taxpayer name is the only column that can hold a comma, so the ones after it count from the
  // end of the row.
  const last = columns.length - 1;
  const form = efileFormForReturnType(columns[last - 3]);
  const taxPeriod = columns[TAX_PERIOD_COLUMN];
  const objectId = detached(columns[last - 1]);
  const batchId = detached(columns[last]);
  if (!form || !/^\d{6}$/.test(taxPeriod) || !/^\d+$/.test(objectId) || !/^\w+$/.test(batchId)) {
    return null;
  }
  return { ein, form, taxPeriod, objectId, batchId, indexYear };
}

export function parseFilingIndex(
  csv: string,
  indexYear: number,
  wanted: ReadonlySet<string>,
): FilingRef[] {
  const refs: FilingRef[] = [];
  let rowStart = firstRowOffset(csv);
  while (rowStart < csv.length) {
    const newline = csv.indexOf('\n', rowStart);
    const rowEnd = newline < 0 ? csv.length : newline;
    const ein = einInRow(csv, rowStart, rowEnd);
    if (ein !== null && wanted.has(ein)) {
      const ref = parseRow(csv.slice(rowStart, rowEnd), ein, indexYear);
      if (ref) refs.push(ref);
    }
    rowStart = rowEnd + 1;
  }
  return refs;
}

/** Object ids are digits too long for a number. The longer one is the larger. */
function compareObjectIds(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * When the IRS took a return in, as digits that sort by date. An object id is four digits of year,
 * one digit unrelated to the date, three of day and then a sequence, so the whole id does not sort
 * by date. The day agrees with the return's own timestamp or falls a few days after it on 1,519 of
 * the county's 1,550 returns.
 */
function submissionDay(objectId: string): string {
  return objectId.slice(0, 4) + objectId.slice(5, 8);
}

function compareFilings(a: FilingRef, b: FilingRef): number {
  if (a.taxPeriod !== b.taxPeriod) return a.taxPeriod < b.taxPeriod ? -1 : 1;
  if (a.form !== b.form) return FORM_RANK[a.form] - FORM_RANK[b.form];
  return (
    compareObjectIds(submissionDay(a.objectId), submissionDay(b.objectId)) ||
    compareObjectIds(a.objectId, b.objectId) ||
    a.indexYear - b.indexYear
  );
}

/**
 * Latest return per EIN: newest taxPeriod, then 990 over 990-EZ over 990-PF, then the last one the
 * IRS took in, because a second return for one period is an amendment.
 */
export function latestFilings(refs: readonly FilingRef[]): Map<string, FilingRef> {
  const latest = new Map<string, FilingRef>();
  for (const ref of refs) {
    const current = latest.get(ref.ein);
    if (!current || compareFilings(ref, current) > 0) latest.set(ref.ein, ref);
  }
  return latest;
}

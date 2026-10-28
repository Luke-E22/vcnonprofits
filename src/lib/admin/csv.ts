// The CSV writer behind the admin exports (SPEC 5.12): the Prospects export for the Notion CRM and
// the members export. Every field is quoted, quotes inside a field are doubled, rows end in CRLF
// (RFC 4180), and a cell that a spreadsheet would read as a formula gets a leading apostrophe so
// opening the file can never run one. Pure: no database, no Next.js.

export type CsvValue = string | number | boolean | null | undefined;

/** Characters that start a formula in Excel, Google Sheets, Numbers and LibreOffice. */
export const FORMULA_PREFIXES = ['=', '+', '-', '@', '\t', '\r'] as const;

export const CSV_LINE_END = '\r\n';

function cellText(value: CsvValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return String(value);
}

/** A value that would start a formula is prefixed with an apostrophe, which shows as text. */
export function neutralizeFormula(text: string): string {
  return FORMULA_PREFIXES.some((prefix) => text.startsWith(prefix)) ? `'${text}` : text;
}

/** One quoted field: formula characters neutralized, quotes doubled, always wrapped in quotes. */
export function csvCell(value: CsvValue): string {
  const text = neutralizeFormula(cellText(value));
  return `"${text.replace(/"/g, '""')}"`;
}

/** One row, CRLF included. */
export function csvRow(values: readonly CsvValue[]): string {
  return values.map(csvCell).join(',') + CSV_LINE_END;
}

/** A whole document from a header and rows, for tests and small files. */
export function csvDocument(
  header: readonly string[],
  rows: readonly (readonly CsvValue[])[],
): string {
  return [header, ...rows].map(csvRow).join('');
}

/**
 * A byte stream of the header and then each row as the iterator yields it, so a long export is
 * written while it is read instead of held in memory. An error from the iterator ends the stream
 * with that error, which the browser reports as a failed download rather than a short file.
 */
export function csvStream(
  header: readonly string[],
  rows: AsyncIterable<readonly CsvValue[]> | Iterable<readonly CsvValue[]>,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const iterator =
    Symbol.asyncIterator in rows
      ? (rows as AsyncIterable<readonly CsvValue[]>)[Symbol.asyncIterator]()
      : (rows as Iterable<readonly CsvValue[]>)[Symbol.iterator]();
  let headerSent = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!headerSent) {
        headerSent = true;
        controller.enqueue(encoder.encode(csvRow(header)));
        return;
      }
      try {
        const next = await iterator.next();
        if (next.done) {
          controller.close();
          return;
        }
        controller.enqueue(encoder.encode(csvRow(next.value)));
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      await iterator.return?.();
    },
  });
}

/** YYYY-MM-DD for a date in Ventura County's time zone. */
export function isoDateInCounty(date: Date): string {
  // en-CA formats a date as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/** "vcn-prospects-2026-10-28.csv". */
export function csvFilename(base: string, date: Date): string {
  return `${base}-${isoDateInCounty(date)}.csv`;
}

/** The download response: a CSV attachment with a dated filename, never cached. */
export function csvResponse(filename: string, body: ReadableStream<Uint8Array>): Response {
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

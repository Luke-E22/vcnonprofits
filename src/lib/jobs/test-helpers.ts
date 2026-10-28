// An import_logs table for tests of the IRS refresh run row (claimIrsRefresh in ./irs-refresh.ts):
// a responder for fakeSupabase (src/lib/admin/test-helpers.ts) that keeps the rows, answers the
// eq, is and gte filters and the started_at and id order the claim uses, and records inserts and
// deletes. Nothing here is imported by production code.

import type { RecordedCall, RecordedQuery } from '@/lib/admin/test-helpers';

export interface ImportLogRow {
  id: string;
  source: string | null;
  started_at: string;
  finished_at: string | null;
  counts: unknown;
  note: string | null;
}

/** The nth id the table hands out, a valid UUID. */
export function runRowId(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

function matches(row: ImportLogRow, call: RecordedQuery): boolean {
  return call.filters.every(({ method, args }) => {
    const value = row[args[0] as keyof ImportLogRow];
    if (method === 'eq') return value === args[1];
    if (method === 'is') return value === args[1];
    if (method === 'gte') return typeof value === 'string' && value >= String(args[1]);
    throw new Error(`The import_logs fake does not answer ${method}.`);
  });
}

function ordered(rows: ImportLogRow[], call: RecordedQuery): ImportLogRow[] {
  const orders = call.modifiers.filter((modifier) => modifier.method === 'order');
  return [...rows].sort((a, b) => {
    for (const { args } of orders) {
      const column = args[0] as keyof ImportLogRow;
      const ascending = (args[1] as { ascending?: boolean } | undefined)?.ascending !== false;
      const left = String(a[column] ?? '');
      const right = String(b[column] ?? '');
      if (left !== right) return (left < right ? -1 : 1) * (ascending ? 1 : -1);
    }
    return 0;
  });
}

export interface ImportLogTable {
  rows: ImportLogRow[];
  /** Answers import_logs calls; every other call gets undefined, for a wrapping responder. */
  respond(call: RecordedCall): { data?: unknown; error?: { message: string } } | undefined;
  /** Makes the next import_logs call of this action fail with this message. */
  failNext(action: 'select' | 'insert' | 'delete', message: string): void;
}

export function importLogTable(initial: Array<Partial<ImportLogRow>> = []): ImportLogTable {
  let issued = 0;
  const failures: Partial<Record<'select' | 'insert' | 'delete', string>> = {};
  const rows: ImportLogRow[] = initial.map((row, index) => ({
    id: row.id ?? runRowId(900 + index),
    source: row.source ?? 'irs_bmf',
    started_at: row.started_at ?? new Date().toISOString(),
    finished_at: row.finished_at ?? null,
    counts: row.counts ?? null,
    note: row.note ?? null,
  }));

  return {
    rows,
    failNext(action, message) {
      failures[action] = message;
    },
    respond(call) {
      if (call.kind !== 'query' || call.table !== 'import_logs') return undefined;
      const action = call.action as 'select' | 'insert' | 'delete';
      const failure = failures[action];
      if (failure) {
        delete failures[action];
        return { error: { message: failure } };
      }
      if (call.action === 'select') {
        return {
          data: ordered(
            rows.filter((row) => matches(row, call)),
            call,
          ),
        };
      }
      if (call.action === 'insert') {
        const values = call.values as Partial<ImportLogRow>;
        const row: ImportLogRow = {
          id: runRowId(++issued),
          source: values.source ?? null,
          started_at: values.started_at ?? new Date().toISOString(),
          finished_at: values.finished_at ?? null,
          counts: values.counts ?? null,
          note: values.note ?? null,
        };
        rows.push(row);
        return { data: { id: row.id } };
      }
      if (call.action === 'delete') {
        for (let index = rows.length - 1; index >= 0; index -= 1) {
          if (matches(rows[index], call)) rows.splice(index, 1);
        }
        return { data: null };
      }
      throw new Error(`The import_logs fake does not answer ${call.action}.`);
    },
  };
}

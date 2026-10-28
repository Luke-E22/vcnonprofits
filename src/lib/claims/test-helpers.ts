// Fakes for the claims tests: a tiny in-memory stand-in for the parts of supabase-js the claim
// flow calls (from().select/insert/update/delete with eq, neq, is and or filters, auth.getUser,
// storage.list). Every call records which client made it, so a test can tell the request client
// from the service role.
// Not part of the public module; only *.test.ts files import it.

export type Row = Record<string, unknown>;

export interface FakeCall {
  table: string;
  op: 'select' | 'insert' | 'update' | 'delete';
  values?: Row;
  columns?: string;
  returning?: string;
  filters: Array<[kind: 'eq' | 'neq' | 'is' | 'or', column: string, value?: unknown]>;
  single?: 'single' | 'maybe';
  /** Which client made the call: 'admin' (the default) or 'request'. */
  client: string;
}

export interface FakeError {
  message: string;
  code?: string;
}

export interface FakeDbOptions {
  /** Return an error for a call to simulate a database failure. */
  failOn?: (call: FakeCall) => FakeError | null;
  /** Ids for inserted rows, in order. */
  ids?: string[];
  now?: string;
}

function matchesOr(row: Row, filter: string): boolean {
  return filter.split(',').some((part) => {
    const [column, op, ...rest] = part.split('.');
    const value = rest.join('.');
    if (op === 'is' && value === 'null') return row[column] === null || row[column] === undefined;
    if (op === 'eq') return String(row[column]) === value;
    return false;
  });
}

function pick(row: Row, columns: string | undefined): Row {
  if (!columns || columns.trim() === '*') return { ...row };
  return Object.fromEntries(
    columns.split(',').map((column) => [column.trim(), row[column.trim()] ?? null]),
  );
}

/** A query builder over in-memory tables, recording every call it resolves. */
export function fakeDb(seed: Record<string, Row[]>, options: FakeDbOptions = {}) {
  const tables: Record<string, Row[]> = Object.fromEntries(
    Object.entries(seed).map(([name, rows]) => [name, rows.map((row) => ({ ...row }))]),
  );
  const calls: FakeCall[] = [];
  const ids = [...(options.ids ?? [])];
  let counter = 0;

  function run(call: FakeCall): { data: unknown; error: FakeError | null } {
    calls.push(call);
    const failure = options.failOn?.(call) ?? null;
    if (failure) return { data: null, error: failure };
    const rows = (tables[call.table] ??= []);
    const matches = (row: Row) =>
      call.filters.every(([kind, column, value]) => {
        if (kind === 'eq') return row[column] === value;
        if (kind === 'neq') return row[column] !== value;
        if (kind === 'is') return (row[column] ?? null) === value;
        return matchesOr(row, column);
      });

    if (call.op === 'select') {
      const found = rows.filter(matches).map((row) => pick(row, call.columns));
      if (call.single) return { data: found[0] ?? null, error: null };
      return { data: found, error: null };
    }
    if (call.op === 'update') {
      const hit = rows.filter(matches);
      hit.forEach((row) => Object.assign(row, call.values));
      return {
        data: call.returning !== undefined ? hit.map((row) => pick(row, call.returning)) : null,
        error: null,
      };
    }
    if (call.op === 'insert') {
      const values = call.values ?? {};
      if (call.table === 'org_claims') {
        const open = rows.some(
          (row) =>
            row.org_id === values.org_id &&
            row.user_id === values.user_id &&
            (row.status === 'pending' || row.status === 'approved'),
        );
        if (open) {
          return {
            data: null,
            error: { message: 'duplicate key value violates unique constraint', code: '23505' },
          };
        }
      }
      counter += 1;
      const row: Row = {
        id: ids.shift() ?? `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`,
        created_at: options.now ?? '2026-10-28T17:00:00.000Z',
        note: null,
        evidence_path: null,
        reviewed_by: null,
        reviewed_at: null,
        ...values,
      };
      rows.push(row);
      const returned = pick(row, call.returning);
      return {
        data: call.returning === undefined ? null : call.single ? returned : [returned],
        error: null,
      };
    }
    if (call.op === 'delete') {
      const removed = rows.filter(matches);
      tables[call.table] = rows.filter((row) => !matches(row));
      return {
        data: call.returning !== undefined ? removed.map((row) => pick(row, call.returning)) : null,
        error: null,
      };
    }
    return { data: null, error: null };
  }

  function from(table: string, client = 'admin') {
    const call: FakeCall = { table, op: 'select', filters: [], client };
    const chain = {
      select(columns?: string) {
        if (call.op === 'select') call.columns = columns;
        else call.returning = columns ?? '*';
        return chain;
      },
      insert(values: Row) {
        call.op = 'insert';
        call.values = values;
        return chain;
      },
      update(values: Row) {
        call.op = 'update';
        call.values = values;
        return chain;
      },
      delete() {
        call.op = 'delete';
        return chain;
      },
      eq(column: string, value: unknown) {
        call.filters.push(['eq', column, value]);
        return chain;
      },
      neq(column: string, value: unknown) {
        call.filters.push(['neq', column, value]);
        return chain;
      },
      is(column: string, value: unknown) {
        call.filters.push(['is', column, value]);
        return chain;
      },
      or(filter: string) {
        call.filters.push(['or', filter]);
        return chain;
      },
      order() {
        return chain;
      },
      limit() {
        return chain;
      },
      maybeSingle() {
        call.single = 'maybe';
        return Promise.resolve(run(call));
      },
      single() {
        call.single = 'single';
        return Promise.resolve(run(call));
      },
      then<T>(
        resolve: (value: { data: unknown; error: FakeError | null }) => T,
        reject?: (reason: unknown) => T,
      ) {
        return Promise.resolve(run(call)).then(resolve, reject);
      },
    };
    return chain;
  }

  return { from, tables, calls };
}

export interface FakeUser {
  id: string;
  email: string | null;
  email_confirmed_at?: string | null;
}

/** A request client: fakeDb plus auth.getUser and a claim-evidence listing. */
export function fakeRequestClient(
  db: ReturnType<typeof fakeDb>,
  options: { user: FakeUser | null; storedFiles?: Record<string, string[]> },
) {
  const listCalls: Array<{ bucket: string; folder: string; search?: string }> = [];
  return {
    from: (table: string) => db.from(table, 'request'),
    auth: {
      async getUser() {
        return options.user
          ? { data: { user: options.user }, error: null }
          : { data: { user: null }, error: { message: 'Auth session missing' } };
      },
    },
    storage: {
      from(bucket: string) {
        return {
          async list(folder: string, opts?: { search?: string }) {
            listCalls.push({ bucket, folder, search: opts?.search });
            const names = options.storedFiles?.[folder] ?? [];
            return {
              data: names
                .filter((name) => !opts?.search || name.includes(opts.search))
                .map((name) => ({ name })),
              error: null,
            };
          },
        };
      },
    },
    listCalls,
  };
}

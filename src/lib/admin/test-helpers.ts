// A recording fake of the Supabase client for this unit's tests. Every awaited query, rpc and
// storage call is recorded in order, and a responder decides what each one returns, so a test can
// assert both what was asked and the order of the writes. Nothing here is imported by production
// code.

import type { AdminSupabaseClient } from '@/lib/supabase/admin';

export type FakeAction = 'select' | 'insert' | 'update' | 'upsert' | 'delete';

export interface FakeFilter {
  method: string;
  args: unknown[];
}

export interface RecordedQuery {
  kind: 'query';
  table: string;
  action: FakeAction;
  columns: string | null;
  values: unknown;
  options: unknown;
  filters: FakeFilter[];
  modifiers: FakeFilter[];
  /** A write followed by .select(): the rows are asked for back. */
  returning: boolean;
}

export interface RecordedRpc {
  kind: 'rpc';
  fn: string;
  args: unknown;
  /** Filters and modifiers chained on the call, as on a query (a paged rpc read). */
  filters?: FakeFilter[];
  modifiers?: FakeFilter[];
}

export interface RecordedStorage {
  kind: 'storage';
  bucket: string;
  method: string;
  args: unknown[];
}

export type RecordedCall = RecordedQuery | RecordedRpc | RecordedStorage;

export interface FakeResponse {
  data?: unknown;
  error?: { message: string; code?: string } | null;
  count?: number | null;
  status?: number;
}

export type FakeResponder = (call: RecordedCall) => FakeResponse | undefined | void;

const FILTER_METHODS = [
  'eq',
  'neq',
  'gt',
  'gte',
  'lt',
  'lte',
  'like',
  'ilike',
  'is',
  'in',
  'contains',
  'containedBy',
  'overlaps',
  'not',
  'or',
  'filter',
  'match',
  'textSearch',
] as const;

const MODIFIER_METHODS = ['order', 'range', 'limit', 'single', 'maybeSingle'] as const;

/**
 * A keyset page the way PostgREST answers one: for a call ordered by id with a limit, or one
 * asking for the ids after gt('id', x), an array of rows is sorted by id, cut after x and cut at
 * the limit. Every other response is returned as the responder gave it, so a responder can answer
 * each page of readAllById (src/lib/data/supabase.ts) with the whole list.
 */
function keysetPage(call: RecordedCall, data: unknown): unknown {
  if (call.kind === 'storage' || !Array.isArray(data)) return data;
  const filters = call.filters ?? [];
  const modifiers = call.modifiers ?? [];
  const after = filters.find((filter) => filter.method === 'gt' && filter.args[0] === 'id')
    ?.args[1];
  const byId = modifiers.some(
    (modifier) => modifier.method === 'order' && modifier.args[0] === 'id',
  );
  const limit = modifiers.find((modifier) => modifier.method === 'limit')?.args[0];
  if (after === undefined && !(byId && typeof limit === 'number')) return data;
  const idOf = (row: unknown) => String((row as { id?: unknown } | null)?.id ?? '');
  const sorted = [...data].sort((a, b) => (idOf(a) < idOf(b) ? -1 : idOf(a) > idOf(b) ? 1 : 0));
  const kept = typeof after === 'string' ? sorted.filter((row) => idOf(row) > after) : sorted;
  return typeof limit === 'number' ? kept.slice(0, limit) : kept;
}

function respond(responder: FakeResponder, call: RecordedCall) {
  const response = responder(call) ?? {};
  const error = response.error ?? null;
  return {
    data: error ? null : keysetPage(call, response.data ?? null),
    error,
    count: response.count ?? null,
    status: response.status ?? (error ? 400 : 200),
    statusText: error ? 'Bad Request' : 'OK',
  };
}

class FakeQuery {
  private action: FakeAction | null = null;
  private columns: string | null = null;
  private values: unknown = undefined;
  private options: unknown = undefined;
  private returning = false;
  private readonly filters: FakeFilter[] = [];
  private readonly modifiers: FakeFilter[] = [];

  constructor(
    private readonly table: string,
    private readonly calls: RecordedCall[],
    private readonly responder: FakeResponder,
  ) {
    for (const method of FILTER_METHODS) {
      (this as unknown as Record<string, unknown>)[method] = (...args: unknown[]) => {
        this.filters.push({ method, args });
        return this;
      };
    }
    for (const method of MODIFIER_METHODS) {
      (this as unknown as Record<string, unknown>)[method] = (...args: unknown[]) => {
        this.modifiers.push({ method, args });
        return this;
      };
    }
  }

  select(columns?: string, options?: unknown) {
    if (this.action === null) {
      this.action = 'select';
      this.columns = columns ?? '*';
      this.options = options;
    } else {
      this.returning = true;
      this.columns = columns ?? '*';
    }
    return this;
  }

  insert(values: unknown, options?: unknown) {
    return this.write('insert', values, options);
  }

  update(values: unknown, options?: unknown) {
    return this.write('update', values, options);
  }

  upsert(values: unknown, options?: unknown) {
    return this.write('upsert', values, options);
  }

  delete(options?: unknown) {
    return this.write('delete', undefined, options);
  }

  private write(action: FakeAction, values: unknown, options: unknown) {
    this.action = action;
    this.values = values;
    this.options = options;
    return this;
  }

  then<TResult1, TResult2 = never>(
    onFulfilled?: (value: ReturnType<typeof respond>) => TResult1 | PromiseLike<TResult1>,
    onRejected?: (reason: unknown) => TResult2 | PromiseLike<TResult2>,
  ): Promise<TResult1 | TResult2> {
    const call: RecordedQuery = {
      kind: 'query',
      table: this.table,
      action: this.action ?? 'select',
      columns: this.columns,
      values: this.values,
      options: this.options,
      filters: [...this.filters],
      modifiers: [...this.modifiers],
      returning: this.returning,
    };
    this.calls.push(call);
    return Promise.resolve(respond(this.responder, call)).then(onFulfilled, onRejected);
  }
}

export interface FakeSupabase {
  client: AdminSupabaseClient;
  calls: RecordedCall[];
  /** The recorded queries only, as "action table" strings in order. */
  sequence(): string[];
  /** The recorded writes only, as "action table" strings in order. */
  writes(): string[];
}

/** A recording fake client. The responder sees each call when it is awaited. */
export function fakeSupabase(responder: FakeResponder = () => undefined): FakeSupabase {
  const calls: RecordedCall[] = [];
  const client = {
    from(table: string) {
      return new FakeQuery(table, calls, responder);
    },
    rpc(fn: string, args?: unknown) {
      const call: RecordedRpc = { kind: 'rpc', fn, args, filters: [], modifiers: [] };
      const builder: Record<string, unknown> = {
        then<TResult1, TResult2 = never>(
          onFulfilled?: (value: ReturnType<typeof respond>) => TResult1 | PromiseLike<TResult1>,
          onRejected?: (reason: unknown) => TResult2 | PromiseLike<TResult2>,
        ) {
          calls.push(call);
          return Promise.resolve(respond(responder, call)).then(onFulfilled, onRejected);
        },
      };
      for (const method of FILTER_METHODS) {
        builder[method] = (...methodArgs: unknown[]) => {
          call.filters?.push({ method, args: methodArgs });
          return builder;
        };
      }
      for (const method of MODIFIER_METHODS) {
        builder[method] = (...methodArgs: unknown[]) => {
          call.modifiers?.push({ method, args: methodArgs });
          return builder;
        };
      }
      return builder;
    },
    storage: {
      from(bucket: string) {
        return {
          async createSignedUrl(...args: unknown[]) {
            const call: RecordedStorage = {
              kind: 'storage',
              bucket,
              method: 'createSignedUrl',
              args,
            };
            calls.push(call);
            return respond(responder, call);
          },
        };
      },
    },
  };

  const describe = (call: RecordedCall): string =>
    call.kind === 'query'
      ? `${call.action} ${call.table}`
      : call.kind === 'rpc'
        ? `rpc ${call.fn}`
        : `storage ${call.bucket}.${call.method}`;

  return {
    client: client as unknown as AdminSupabaseClient,
    calls,
    sequence: () => calls.map(describe),
    writes: () =>
      calls
        .filter((call) => call.kind !== 'query' || call.action !== 'select')
        .filter((call) => call.kind !== 'storage')
        .map(describe),
  };
}

/** The value a recorded query filtered a column on with eq, or undefined. */
export function eqValue(call: RecordedQuery, column: string): unknown {
  return call.filters.find((filter) => filter.method === 'eq' && filter.args[0] === column)
    ?.args[1];
}

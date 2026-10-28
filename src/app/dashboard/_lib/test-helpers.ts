// A fake of the request Supabase client for the dashboard's action tests. It records every query
// (table, operation, values, columns and filters) so a test can assert exactly what an action
// wrote and to which rows, and it answers from responders keyed by "table.operation". Nothing in
// production imports this file.

import { vi } from 'vitest';

import type { ServerSupabaseClient } from '@/lib/supabase/server';

import type { DashboardOrganization, MemberPage } from './member';

export const USER_ID = '11111111-1111-4111-8111-111111111111';
export const ORG_ID = '22222222-2222-4222-8222-222222222222';
export const OTHER_ORG_ID = '99999999-9999-4999-8999-999999999999';
export const ITEM_ID = '33333333-3333-4333-8333-333333333333';
export const POSITION_ID = '44444444-4444-4444-8444-444444444444';

export type Operation = 'select' | 'insert' | 'update' | 'delete' | 'upsert';

export interface RecordedQuery {
  table: string;
  operation: Operation;
  /** The select list, or the columns returned after a write. */
  columns: string | null;
  selectOptions?: unknown;
  values?: unknown;
  /** Filters in call order, e.g. ['eq', 'id', ORG_ID]. */
  filters: Array<[string, ...unknown[]]>;
  /** order, limit, maybeSingle, single, in call order. */
  modifiers: Array<[string, ...unknown[]]>;
}

export interface FakeResponse {
  data?: unknown;
  error?: { message: string; code?: string } | null;
  count?: number | null;
}

export type Responder = FakeResponse | ((query: RecordedQuery) => FakeResponse);

export interface FakeProfile {
  role: string;
  org_id: string | null;
  email?: string | null;
}

export interface FakeSupabaseOptions {
  user?: { id: string; email?: string } | null;
  profile?: FakeProfile | null;
  /** Keyed by "table.operation", for example "organizations.update". */
  responses?: Record<string, Responder>;
  /** Keyed by function name. */
  rpc?: Record<string, FakeResponse>;
}

export interface FakeSupabase {
  client: unknown;
  queries: RecordedQuery[];
  rpcCalls: Array<{ name: string; args: unknown }>;
  /** The queries an action made, without the profile lookup every action starts with. */
  writes(): RecordedQuery[];
  find(table: string, operation: Operation): RecordedQuery | undefined;
}

const FILTERS = ['eq', 'neq', 'is', 'in', 'gt', 'gte', 'lt', 'lte', 'contains', 'match', 'like'];
const MODIFIERS = ['order', 'limit', 'range', 'maybeSingle', 'single'];

export function createFakeSupabase(options: FakeSupabaseOptions = {}): FakeSupabase {
  const user =
    options.user === undefined ? { id: USER_ID, email: 'director@example.org' } : options.user;
  const profile =
    options.profile === undefined
      ? { role: 'member', org_id: ORG_ID, email: 'director@example.org' }
      : options.profile;
  const queries: RecordedQuery[] = [];
  const rpcCalls: Array<{ name: string; args: unknown }> = [];

  function respond(query: RecordedQuery): FakeResponse {
    if (query.table === 'profiles' && query.operation === 'select') {
      return { data: profile ? { id: user?.id ?? USER_ID, ...profile } : null, error: null };
    }
    const responder = options.responses?.[`${query.table}.${query.operation}`];
    const response = typeof responder === 'function' ? responder(query) : responder;
    if (response) return { data: null, error: null, ...response };
    // Writes that return rows answer with one row by default, so "nothing matched" is opt-in.
    if (query.operation !== 'select' && query.columns)
      return { data: [{ id: 'row' }], error: null };
    return { data: null, error: null };
  }

  function from(table: string) {
    const query: RecordedQuery = {
      table,
      operation: 'select',
      columns: null,
      filters: [],
      modifiers: [],
    };
    const builder: Record<string, unknown> = {};
    builder.select = (columns?: string, selectOptions?: unknown) => {
      query.columns = columns ?? '*';
      if (selectOptions !== undefined) query.selectOptions = selectOptions;
      return builder;
    };
    for (const operation of ['insert', 'update', 'upsert'] as const) {
      builder[operation] = (values: unknown) => {
        query.operation = operation;
        query.values = values;
        return builder;
      };
    }
    builder.delete = () => {
      query.operation = 'delete';
      return builder;
    };
    for (const name of FILTERS) {
      builder[name] = (...args: unknown[]) => {
        query.filters.push([name, ...args]);
        return builder;
      };
    }
    for (const name of MODIFIERS) {
      builder[name] = (...args: unknown[]) => {
        query.modifiers.push([name, ...args]);
        return builder;
      };
    }
    builder.then = (
      resolve: (value: FakeResponse) => unknown,
      reject?: (reason: unknown) => unknown,
    ) => {
      queries.push(query);
      return Promise.resolve(respond(query)).then(resolve, reject);
    };
    return builder;
  }

  const client = {
    auth: {
      getUser: vi.fn(async () => ({ data: { user }, error: null })),
    },
    from: vi.fn(from),
    rpc: vi.fn(async (name: string, args: unknown) => {
      rpcCalls.push({ name, args });
      return { data: null, error: null, ...options.rpc?.[name] };
    }),
  };

  return {
    client,
    queries,
    rpcCalls,
    writes: () => queries.filter((query) => query.table !== 'profiles'),
    find: (table, operation) =>
      queries.find((query) => query.table === table && query.operation === operation),
  };
}

/** A FormData from a plain object; arrays become repeated entries. */
export function formDataOf(fields: Record<string, string | string[] | File>): FormData {
  const formData = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    if (Array.isArray(value)) {
      for (const entry of value) formData.append(name, entry);
    } else {
      formData.append(name, value);
    }
  }
  return formData;
}

/** The member's organization row as loadMemberPage returns it, for page render tests. */
export function dashboardOrganization(overrides: Partial<DashboardOrganization> = {}) {
  const organization: DashboardOrganization = {
    id: ORG_ID,
    slug: 'food-share-oxnard',
    name: 'Food Share',
    mission: null,
    description: null,
    website: null,
    phone: null,
    donate_url: null,
    logo_path: null,
    cause_areas: ['basic_needs'],
    cities_served: [],
    countywide: false,
    match_vector: {},
    verified: true,
    featured: false,
    featured_comped: false,
    founding_partner: false,
    irs_status: 'active',
    admin_hidden: false,
    revenue_amount: null,
    updated_at: '2026-10-01T00:00:00Z',
    ...overrides,
  };
  return organization;
}

/** A ready MemberPage on a fake client, for page render tests that mock loadMemberPage. */
export function readyMemberPage(
  supabase: FakeSupabase,
  organization: DashboardOrganization = dashboardOrganization(),
): MemberPage {
  return {
    kind: 'ready',
    supabase: supabase.client as ServerSupabaseClient,
    profile: {
      id: USER_ID,
      email: 'director@example.org',
      full_name: null,
      role: 'member',
      org_id: ORG_ID,
      created_at: '2026-10-01T00:00:00Z',
      updated_at: '2026-10-01T00:00:00Z',
    },
    orgId: ORG_ID,
    organization,
  };
}

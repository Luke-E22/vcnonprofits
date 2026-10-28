import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type { AdminSupabaseClient } from '@/lib/supabase/admin';

import { EVENT_KEY_PREFIX, createSupabaseMembershipStore, eventKey } from './store';
import { fakeMembership } from './test-helpers';

type Result = {
  data?: unknown;
  error?: { code?: string; message: string } | null;
  count?: number | null;
};
type Call = { target: string; chain: Array<{ method: string; args: unknown[] }> };

/** A chainable fake: every method records itself, and awaiting the chain yields the next result. */
function fakeAdmin(results: Result[]) {
  const calls: Call[] = [];
  const queue = [...results];
  function builder(call: Call): unknown {
    return new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === 'then') {
            const result = queue.shift() ?? { data: null, error: null };
            return (resolve: (value: unknown) => void) => resolve(result);
          }
          return (...args: unknown[]) => {
            call.chain.push({ method: String(prop), args });
            return builder(call);
          };
        },
      },
    );
  }
  const client = {
    from(table: string) {
      const call: Call = { target: table, chain: [] };
      calls.push(call);
      return builder(call);
    },
    rpc(name: string, args: unknown) {
      const call: Call = { target: `rpc:${name}`, chain: [{ method: 'args', args: [args] }] };
      calls.push(call);
      return builder(call);
    },
  };
  return { admin: client as unknown as AdminSupabaseClient, calls };
}

const methods = (call: Call) => call.chain.map((step) => step.method);

describe('createSupabaseMembershipStore', () => {
  it('reads a membership by organization and by subscription', async () => {
    const row = fakeMembership();
    const { admin, calls } = fakeAdmin([{ data: row }, { data: null }]);
    const store = createSupabaseMembershipStore(admin);
    expect(await store.getByOrgId('org_1')).toBe(row);
    expect(calls[0].target).toBe('memberships');
    expect(methods(calls[0])).toEqual(['select', 'eq', 'maybeSingle']);
    expect(calls[0].chain[1].args).toEqual(['org_id', 'org_1']);
    expect(await store.getBySubscriptionId('sub_9')).toBeNull();
    expect(calls[1].chain[1].args).toEqual(['stripe_subscription_id', 'sub_9']);
  });

  it('upserts by org_id and returns the stored row', async () => {
    const row = fakeMembership({ status: 'past_due' });
    const { admin, calls } = fakeAdmin([{ data: row }]);
    const store = createSupabaseMembershipStore(admin);
    const values = { org_id: 'org_1', tier: 'quarterly', status: 'past_due' as const };
    expect(await store.upsert(values)).toBe(row);
    expect(methods(calls[0])).toEqual(['upsert', 'select', 'single']);
    expect(calls[0].chain[0].args).toEqual([values, { onConflict: 'org_id' }]);
  });

  it('throws a readable error when a write fails', async () => {
    const { admin } = fakeAdmin([
      { data: null, error: { code: '23514', message: 'check violation' } },
    ]);
    const store = createSupabaseMembershipStore(admin);
    await expect(
      store.upsert({ org_id: 'org_1', tier: 'quarterly', status: 'active' }),
    ).rejects.toThrow('Could not write the membership (23514): check violation');
  });

  it('sets organizations.featured', async () => {
    const { admin, calls } = fakeAdmin([{ error: null }]);
    await createSupabaseMembershipStore(admin).setOrganizationFeatured('org_1', true);
    expect(calls[0].target).toBe('organizations');
    expect(calls[0].chain[0]).toEqual({ method: 'update', args: [{ featured: true }] });
    expect(calls[0].chain[1].args).toEqual(['id', 'org_1']);
  });

  it('reads the organization flags and the claimant email', async () => {
    const { admin, calls } = fakeAdmin([
      {
        data: {
          name: 'Food Share',
          founding_partner: false,
          featured_comped: true,
          cause_areas: ['basic_needs'],
          claimed_by: 'user_1',
        },
      },
      { data: { email: 'director@example.org' } },
    ]);
    const flags = await createSupabaseMembershipStore(admin).getOrganizationFlags('org_1');
    expect(flags).toEqual({
      name: 'Food Share',
      founding_partner: false,
      featured_comped: true,
      cause_areas: ['basic_needs'],
      contact_email: 'director@example.org',
    });
    expect(calls[1].target).toBe('profiles');
    expect(calls[1].chain[1].args).toEqual(['id', 'user_1']);
  });

  it('returns null flags for an unknown organization and no email for an unclaimed one', async () => {
    const { admin, calls } = fakeAdmin([
      { data: null },
      {
        data: {
          name: 'Food Share',
          founding_partner: false,
          featured_comped: false,
          cause_areas: [],
          claimed_by: null,
        },
      },
    ]);
    const store = createSupabaseMembershipStore(admin);
    expect(await store.getOrganizationFlags('org_x')).toBeNull();
    expect(await store.getOrganizationFlags('org_1')).toMatchObject({ contact_email: null });
    expect(calls).toHaveLength(2);
  });

  it('reads the Featured cap through settings_get and treats a non-number as no cap', async () => {
    const { admin, calls } = fakeAdmin([
      { data: [{ key: 'featured.cap_per_cause', value: 3 }] },
      { data: [{ key: 'featured.cap_per_cause', value: null }] },
      { data: [] },
    ]);
    const store = createSupabaseMembershipStore(admin);
    expect(await store.getFeaturedCapPerCause()).toBe(3);
    expect(await store.getFeaturedCapPerCause()).toBeNull();
    expect(await store.getFeaturedCapPerCause()).toBeNull();
    expect(calls[0].target).toBe('rpc:settings_get');
    expect(calls[0].chain[0].args).toEqual([{ keys: ['featured.cap_per_cause'] }]);
  });

  it('counts Featured organizations in a cause', async () => {
    const { admin, calls } = fakeAdmin([
      { count: 2, error: null },
      { count: null, error: null },
    ]);
    const store = createSupabaseMembershipStore(admin);
    expect(await store.countFeaturedByCause('arts_culture')).toBe(2);
    expect(await store.countFeaturedByCause('health')).toBe(0);
    expect(methods(calls[0])).toEqual(['select', 'eq', 'contains']);
    expect(calls[0].chain[0].args).toEqual(['id', { count: 'exact', head: true }]);
    expect(calls[0].chain[1].args).toEqual(['featured', true]);
    expect(calls[0].chain[2].args).toEqual(['cause_areas', ['arts_culture']]);
  });

  const NOW = new Date('2026-10-27T12:00:00Z');
  const DUPLICATE = { error: { code: '23505', message: 'duplicate key' } };

  it('claims an event id with an insert of a processing row', async () => {
    const { admin, calls } = fakeAdmin([
      { error: null },
      { error: { code: '42501', message: 'permission denied' } },
    ]);
    const store = createSupabaseMembershipStore(admin, { now: () => NOW });
    expect(await store.claimEvent('evt_1')).toBe('claimed');
    await expect(store.claimEvent('evt_2')).rejects.toThrow('Could not record the event (42501)');
    expect(calls[0].target).toBe('settings');
    expect(calls[0].chain[0]).toEqual({
      method: 'insert',
      args: [
        {
          key: 'stripe.event.evt_1',
          value: { status: 'processing', received_at: '2026-10-27T12:00:00.000Z' },
        },
      ],
    });
    expect(eventKey('evt_1')).toBe(`${EVENT_KEY_PREFIX}evt_1`);
  });

  it('reports a finished event as done and a fresh claim as in progress', async () => {
    const fresh = new Date(NOW.getTime() - 60 * 1000).toISOString();
    const { admin, calls } = fakeAdmin([
      DUPLICATE,
      { data: { value: { status: 'done', completed_at: fresh } } },
      DUPLICATE,
      { data: { value: { status: 'processing', received_at: fresh } } },
    ]);
    const store = createSupabaseMembershipStore(admin, { now: () => NOW });
    expect(await store.claimEvent('evt_1')).toBe('done');
    expect(await store.claimEvent('evt_1')).toBe('in_progress');
    expect(calls).toHaveLength(4);
    expect(methods(calls[1])).toEqual(['select', 'eq', 'maybeSingle']);
    expect(calls[1].chain[1].args).toEqual(['key', 'stripe.event.evt_1']);
  });

  it('takes over a stale claim with a conditional update, and loses the race gracefully', async () => {
    const stale = new Date(NOW.getTime() - 6 * 60 * 1000).toISOString();
    const { admin, calls } = fakeAdmin([
      DUPLICATE,
      { data: { value: { status: 'processing', received_at: stale } } },
      { data: [{ key: 'stripe.event.evt_1' }], error: null },
      DUPLICATE,
      { data: { value: { status: 'processing', received_at: stale } } },
      { data: [], error: null },
    ]);
    const store = createSupabaseMembershipStore(admin, { now: () => NOW });
    expect(await store.claimEvent('evt_1')).toBe('claimed');
    expect(methods(calls[2])).toEqual(['update', 'eq', 'eq', 'select']);
    expect(calls[2].chain[0].args).toEqual([
      { value: { status: 'processing', received_at: '2026-10-27T12:00:00.000Z' } },
    ]);
    expect(calls[2].chain[1].args).toEqual(['key', 'stripe.event.evt_1']);
    expect(calls[2].chain[2].args).toEqual(['value->>received_at', stale]);
    expect(await store.claimEvent('evt_1')).toBe('in_progress');
  });

  it('treats a row with no readable received_at as abandoned', async () => {
    const { admin, calls } = fakeAdmin([
      DUPLICATE,
      { data: { value: { received_at: 'not a date' } } },
      { data: [{ key: 'stripe.event.evt_1' }], error: null },
      DUPLICATE,
      { data: { value: 7 } },
      { data: [{ key: 'stripe.event.evt_1' }], error: null },
    ]);
    const store = createSupabaseMembershipStore(admin, { now: () => NOW });
    expect(await store.claimEvent('evt_1')).toBe('claimed');
    expect(calls[2].chain[2].args).toEqual(['value->>received_at', 'not a date']);
    expect(await store.claimEvent('evt_1')).toBe('claimed');
    expect(methods(calls[5])).toEqual(['update', 'eq', 'is', 'select']);
    expect(calls[5].chain[2].args).toEqual(['value->>received_at', null]);
  });

  it('marks an event done with a completed_at', async () => {
    const { admin, calls } = fakeAdmin([{ error: null }]);
    await createSupabaseMembershipStore(admin, { now: () => NOW }).completeEvent('evt_1');
    expect(calls[0].target).toBe('settings');
    expect(methods(calls[0])).toEqual(['update', 'eq']);
    expect(calls[0].chain[0].args).toEqual([
      { value: { status: 'done', completed_at: '2026-10-27T12:00:00.000Z' } },
    ]);
    expect(calls[0].chain[1].args).toEqual(['key', 'stripe.event.evt_1']);
  });

  it('releases an event id by deleting its key', async () => {
    const { admin, calls } = fakeAdmin([{ error: null }]);
    await createSupabaseMembershipStore(admin).releaseEvent('evt_1');
    expect(calls[0].target).toBe('settings');
    expect(methods(calls[0])).toEqual(['delete', 'eq']);
    expect(calls[0].chain[1].args).toEqual(['key', 'stripe.event.evt_1']);
  });

  it('sends email through the injected sender', async () => {
    const sendEmail = vi.fn(async () => ({ sent: true as const, id: 'email_1' }));
    const { admin } = fakeAdmin([]);
    const store = createSupabaseMembershipStore(admin, { sendEmail });
    const message = { to: 'a@example.org', subject: 'Hello', text: 'Hi', html: '<p>Hi</p>' };
    expect(await store.sendEmail(message)).toEqual({ sent: true, id: 'email_1' });
    expect(sendEmail).toHaveBeenCalledWith(message);
  });
});

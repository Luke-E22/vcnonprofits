import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  compedMembershipValues,
  endCompedMembership,
  ensureFoundingMembership,
  isStripeManaged,
  MembershipRefusedError,
  saveCompedMembership,
} from './memberships';
import { fakeSupabase, type RecordedQuery } from './test-helpers';

const ORG_ID = '11111111-1111-4111-8111-111111111111';

function withMembership(membership: Record<string, unknown> | null) {
  return fakeSupabase((call) =>
    call.kind === 'query' && call.action === 'select' ? { data: membership } : undefined,
  );
}

describe('compedMembershipValues', () => {
  it('gives founding unlimited posts and Featured, and the other tiers their cadence', () => {
    expect(compedMembershipValues('founding')).toEqual({
      tier: 'founding',
      status: 'comped',
      featured_addon: true,
      posts_per_year: null,
      stripe_subscription_id: null,
      current_period_end: null,
    });
    expect(compedMembershipValues('monthly')).toMatchObject({
      featured_addon: false,
      posts_per_year: 12,
    });
  });
});

describe('isStripeManaged', () => {
  it('is true only for a live Stripe subscription', () => {
    expect(isStripeManaged(null)).toBe(false);
    expect(isStripeManaged({ status: 'active', stripe_subscription_id: 'sub_1' })).toBe(true);
    expect(isStripeManaged({ status: 'past_due', stripe_subscription_id: 'sub_1' })).toBe(true);
    expect(isStripeManaged({ status: 'canceled', stripe_subscription_id: 'sub_1' })).toBe(false);
    expect(isStripeManaged({ status: 'comped', stripe_subscription_id: null })).toBe(false);
  });
});

describe('saveCompedMembership', () => {
  it('creates the comped row when there is none', async () => {
    const fake = withMembership(null);
    expect(await saveCompedMembership(fake.client, ORG_ID, 'weekly')).toBe('created');
    const insert = fake.calls[1] as RecordedQuery;
    expect(insert).toMatchObject({ table: 'memberships', action: 'insert' });
    expect(insert.values).toEqual({ org_id: ORG_ID, ...compedMembershipValues('weekly') });
  });

  it('turns a canceled membership into the comped row', async () => {
    const fake = withMembership({ id: 'm1', status: 'canceled', stripe_subscription_id: 'sub_1' });
    expect(await saveCompedMembership(fake.client, ORG_ID, 'founding')).toBe('updated');
    expect(fake.writes()).toEqual(['update memberships']);
  });

  it('refuses a membership Stripe bills and writes nothing', async () => {
    const fake = withMembership({ id: 'm1', status: 'active', stripe_subscription_id: 'sub_1' });
    await expect(saveCompedMembership(fake.client, ORG_ID, 'founding')).rejects.toBeInstanceOf(
      MembershipRefusedError,
    );
    expect(fake.writes()).toEqual([]);
  });
});

describe('endCompedMembership', () => {
  it('cancels a comped membership', async () => {
    const fake = withMembership({ id: 'm1', status: 'comped', stripe_subscription_id: null });
    await endCompedMembership(fake.client, ORG_ID);
    const update = fake.calls[1] as RecordedQuery;
    expect(update.values).toEqual({ status: 'canceled' });
  });

  it('refuses anything that is not comped', async () => {
    const fake = withMembership({ id: 'm1', status: 'active', stripe_subscription_id: 'sub_1' });
    await expect(endCompedMembership(fake.client, ORG_ID)).rejects.toThrow(
      'This organization has no comped membership to end.',
    );
    expect(fake.writes()).toEqual([]);
  });
});

describe('ensureFoundingMembership', () => {
  it('creates the comped founding row only when the organization has no membership', async () => {
    const none = withMembership(null);
    expect(await ensureFoundingMembership(none.client, ORG_ID)).toEqual({
      created: true,
      existing: null,
    });
    expect(none.writes()).toEqual(['insert memberships']);

    const existing = withMembership({ id: 'm1', tier: 'quarterly', status: 'active' });
    expect((await ensureFoundingMembership(existing.client, ORG_ID)).created).toBe(false);
    expect(existing.writes()).toEqual([]);
  });
});

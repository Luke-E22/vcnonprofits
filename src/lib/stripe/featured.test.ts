import { describe, expect, it } from 'vitest';

import {
  GRACE_DAYS,
  GRACE_MS,
  canStartNewSubscription,
  deriveFeatured,
  featuredCapReached,
  featuredCausesFull,
  graceEndsAt,
  postingAllowed,
  withinGrace,
  type MembershipStanding,
} from './featured';
import { DAY, HOUR, T0 } from './test-helpers';

function standing(overrides: Partial<MembershipStanding> = {}): MembershipStanding {
  return {
    status: 'active',
    featured_addon: true,
    status_changed_at: T0.toISOString(),
    ...overrides,
  };
}

const at = (ms: number) => new Date(T0.getTime() + ms);
const flags = { founding_partner: false, featured_comped: false };

describe('deriveFeatured', () => {
  it('is true with the add-on on a membership in good standing', () => {
    for (const status of ['active', 'trialing', 'comped']) {
      expect(deriveFeatured({ membership: standing({ status }), ...flags, now: T0 }), status).toBe(
        true,
      );
    }
  });

  it('is false with the add-on on a canceled membership', () => {
    expect(
      deriveFeatured({ membership: standing({ status: 'canceled' }), ...flags, now: T0 }),
    ).toBe(false);
  });

  it('is false without the add-on whatever the status', () => {
    for (const status of ['active', 'trialing', 'comped', 'past_due', 'canceled']) {
      expect(
        deriveFeatured({
          membership: standing({ status, featured_addon: false }),
          ...flags,
          now: T0,
        }),
        status,
      ).toBe(false);
    }
  });

  it('is false without a membership', () => {
    expect(deriveFeatured({ membership: null, ...flags, now: T0 })).toBe(false);
  });

  it('is true for a founding partner with no membership or a canceled one', () => {
    expect(deriveFeatured({ membership: null, ...flags, founding_partner: true })).toBe(true);
    expect(
      deriveFeatured({
        membership: standing({ status: 'canceled', featured_addon: false }),
        ...flags,
        founding_partner: true,
      }),
    ).toBe(true);
  });

  it('is true for an admin comp whatever the membership says', () => {
    expect(deriveFeatured({ membership: null, ...flags, featured_comped: true })).toBe(true);
    expect(
      deriveFeatured({
        membership: standing({
          status: 'past_due',
          status_changed_at: at(-40 * DAY).toISOString(),
        }),
        ...flags,
        featured_comped: true,
      }),
    ).toBe(true);
  });

  it('keeps Featured for past_due at 13 days 23 hours into the grace', () => {
    const membership = standing({ status: 'past_due' });
    expect(deriveFeatured({ membership, ...flags, now: at(13 * DAY + 23 * HOUR) })).toBe(true);
  });

  it('removes Featured for past_due at 14 days 1 hour', () => {
    const membership = standing({ status: 'past_due' });
    expect(deriveFeatured({ membership, ...flags, now: at(14 * DAY + 1 * HOUR) })).toBe(false);
  });

  it('counts exactly 14 days as inside the grace, like the SQL', () => {
    expect(GRACE_DAYS).toBe(14);
    expect(GRACE_MS).toBe(14 * DAY);
    const membership = standing({ status: 'past_due' });
    expect(deriveFeatured({ membership, ...flags, now: at(14 * DAY) })).toBe(true);
    expect(deriveFeatured({ membership, ...flags, now: at(14 * DAY + 1) })).toBe(false);
  });

  it('is false for past_due when status_changed_at cannot be read', () => {
    const membership = standing({ status: 'past_due', status_changed_at: 'not a date' });
    expect(deriveFeatured({ membership, ...flags, now: T0 })).toBe(false);
  });
});

describe('postingAllowed', () => {
  it('allows active, trialing and comped memberships', () => {
    for (const status of ['active', 'trialing', 'comped']) {
      expect(postingAllowed(standing({ status, featured_addon: false }), T0), status).toBe(true);
    }
  });

  it('allows past_due inside the grace and refuses it after', () => {
    const membership = standing({ status: 'past_due', featured_addon: false });
    expect(postingAllowed(membership, at(13 * DAY + 23 * HOUR))).toBe(true);
    expect(postingAllowed(membership, at(14 * DAY + 1 * HOUR))).toBe(false);
  });

  it('refuses canceled memberships and no membership', () => {
    expect(postingAllowed(standing({ status: 'canceled' }), T0)).toBe(false);
    expect(postingAllowed(null, T0)).toBe(false);
    expect(postingAllowed(undefined, T0)).toBe(false);
  });

  it('does not depend on the Featured add-on', () => {
    expect(postingAllowed(standing({ featured_addon: false }), T0)).toBe(true);
  });
});

describe('withinGrace and graceEndsAt', () => {
  it('ends the grace 14 days after the status change', () => {
    const membership = standing({ status: 'past_due' });
    expect(graceEndsAt(membership)).toEqual(at(14 * DAY));
    expect(withinGrace(membership, at(14 * DAY))).toBe(true);
    expect(withinGrace(membership, at(14 * DAY + 1))).toBe(false);
  });

  it('has no grace for other statuses or a missing membership', () => {
    expect(graceEndsAt(standing({ status: 'active' }))).toBeNull();
    expect(graceEndsAt(standing({ status: 'canceled' }))).toBeNull();
    expect(graceEndsAt(null)).toBeNull();
    expect(graceEndsAt(standing({ status: 'past_due', status_changed_at: 'x' }))).toBeNull();
  });
});

describe('featuredCapReached', () => {
  function capStore(cap: number | null, count: number) {
    return {
      getFeaturedCapPerCause: async () => cap,
      countFeaturedByCause: async () => count,
    };
  }

  it('is false while the setting is null', async () => {
    expect(await featuredCapReached('arts_culture', capStore(null, 50))).toBe(false);
  });

  it('is true at the cap and false below it', async () => {
    expect(await featuredCapReached('arts_culture', capStore(2, 2))).toBe(true);
    expect(await featuredCapReached('arts_culture', capStore(2, 3))).toBe(true);
    expect(await featuredCapReached('arts_culture', capStore(2, 1))).toBe(false);
  });

  it('treats zero, negative and fractional caps as no cap', async () => {
    expect(await featuredCapReached('arts_culture', capStore(0, 5))).toBe(false);
    expect(await featuredCapReached('arts_culture', capStore(-1, 5))).toBe(false);
    expect(await featuredCapReached('arts_culture', capStore(1.5, 5))).toBe(false);
  });
});

describe('featuredCausesFull', () => {
  function countingStore(cap: number | null, counts: Record<string, number>) {
    const asked: string[] = [];
    return {
      asked,
      getFeaturedCapPerCause: async () => cap,
      countFeaturedByCause: async (cause: string) => {
        asked.push(cause);
        return counts[cause] ?? 0;
      },
    };
  }

  it('lists the causes at the cap, in order, once each', async () => {
    const store = countingStore(2, { basic_needs: 2, health: 1, youth: 3 });
    expect(
      await featuredCausesFull(['basic_needs', 'health', 'youth', 'basic_needs'], store),
    ).toEqual(['basic_needs', 'youth']);
    expect(store.asked).toEqual(['basic_needs', 'health', 'youth']);
  });

  it('is empty without a cap and does not count', async () => {
    const store = countingStore(null, { basic_needs: 50 });
    expect(await featuredCausesFull(['basic_needs'], store)).toEqual([]);
    expect(store.asked).toEqual([]);
  });

  it('is empty for an organization with no cause areas', async () => {
    expect(await featuredCausesFull([], countingStore(1, {}))).toEqual([]);
  });
});

describe('canStartNewSubscription', () => {
  const row = (status: string, stripe_subscription_id: string | null) => ({
    status,
    stripe_subscription_id,
  });

  it('allows a missing or canceled membership', () => {
    expect(canStartNewSubscription(null)).toBe(true);
    expect(canStartNewSubscription(undefined)).toBe(true);
    expect(canStartNewSubscription(row('canceled', 'sub_old'))).toBe(true);
    expect(canStartNewSubscription(row('canceled', null))).toBe(true);
  });

  it('refuses a live subscription whatever its standing', () => {
    for (const status of ['active', 'trialing', 'past_due']) {
      expect(canStartNewSubscription(row(status, 'sub_1')), status).toBe(false);
    }
  });

  it('refuses a comped membership and allows a row that tracks no subscription', () => {
    expect(canStartNewSubscription(row('comped', null))).toBe(false);
    expect(canStartNewSubscription(row('active', null))).toBe(true);
  });
});

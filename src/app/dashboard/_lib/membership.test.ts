import { describe, expect, it } from 'vitest';

import {
  FEATURED_DECLINED_MESSAGE,
  NO_FEATURED_GRANT,
  describeMembership,
  graceNoticeTitle,
  postsLine,
  type MembershipRow,
} from './membership';

const NOW = new Date('2026-10-28T19:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

function row(overrides: Partial<MembershipRow> = {}): MembershipRow {
  return {
    tier: 'monthly',
    status: 'active',
    featured_addon: false,
    posts_per_year: 12,
    current_period_end: '2027-10-24T19:00:00Z',
    status_changed_at: '2026-01-10T00:00:00Z',
    stripe_customer_id: 'cus_123',
    stripe_subscription_id: 'sub_123',
    ...overrides,
  };
}

describe('describeMembership', () => {
  it('points to /join when there is no membership', () => {
    expect(describeMembership(null, NOW)).toEqual({
      kind: 'none',
      planName: null,
      postsLine: null,
      statusLabel: null,
      renewalDate: null,
      grace: null,
      featuredOn: false,
      featuredNote: null,
      showManageBilling: false,
      showFeaturedUpsell: false,
      showJoin: true,
    });
  });

  it('shows a founding partner with unlimited posts, Featured and no billing', () => {
    const view = describeMembership(
      row({
        tier: 'founding',
        status: 'comped',
        posts_per_year: null,
        featured_addon: true,
        stripe_customer_id: null,
        stripe_subscription_id: null,
        current_period_end: null,
      }),
      NOW,
    );
    expect(view).toMatchObject({
      kind: 'founding',
      planName: 'Founding partner',
      postsLine: 'Unlimited posts',
      statusLabel: 'Founding partner',
      featuredOn: true,
      showManageBilling: false,
      showFeaturedUpsell: false,
      showJoin: false,
      grace: null,
    });
  });

  it('shows a founding comp an admin ended as ended, not Featured, and offers to join', () => {
    // End the comp sets status canceled and keeps tier founding and featured_addon.
    const ended = row({
      tier: 'founding',
      status: 'canceled',
      posts_per_year: null,
      featured_addon: true,
      stripe_customer_id: null,
      stripe_subscription_id: null,
      current_period_end: null,
    });
    expect(describeMembership(ended, NOW)).toEqual({
      kind: 'ended',
      planName: 'Founding partner',
      postsLine: 'Unlimited posts',
      statusLabel: 'Ended',
      renewalDate: null,
      grace: null,
      // deriveFeatured and reconcile_featured: the add-on of a canceled row never counts.
      featuredOn: false,
      featuredNote: null,
      showManageBilling: false,
      showFeaturedUpsell: false,
      showJoin: true,
    });
  });

  it('keeps Featured on an ended founding comp only through the founding partner flag', () => {
    const ended = row({
      tier: 'founding',
      status: 'canceled',
      posts_per_year: null,
      featured_addon: true,
      stripe_customer_id: null,
      stripe_subscription_id: null,
    });
    const view = describeMembership(ended, NOW, { featured_comped: false, founding_partner: true });
    expect(view).toMatchObject({
      kind: 'ended',
      planName: 'Founding partner',
      statusLabel: 'Ended',
      featuredOn: true,
      featuredNote:
        'Featured placement comes with founding partner status, so there is nothing to add.',
      showFeaturedUpsell: false,
      showJoin: true,
    });
  });

  it('shows a comped membership as complimentary with no billing buttons', () => {
    const view = describeMembership(
      row({ tier: 'weekly', status: 'comped', stripe_customer_id: 'cus_old', posts_per_year: 52 }),
      NOW,
    );
    expect(view).toMatchObject({
      kind: 'complimentary',
      planName: 'Complimentary',
      postsLine: '52 posts a year',
      showManageBilling: false,
      showFeaturedUpsell: false,
    });
  });

  it('shows an active plan with Featured, its renewal date and Manage billing', () => {
    const view = describeMembership(row({ featured_addon: true }), NOW);
    expect(view).toEqual({
      kind: 'paid',
      planName: 'Member monthly',
      postsLine: '12 posts a year',
      statusLabel: 'Active',
      renewalDate: 'October 24, 2027',
      grace: null,
      featuredOn: true,
      featuredNote: null,
      showManageBilling: true,
      showFeaturedUpsell: false,
      showJoin: false,
    });
  });

  it('offers Featured to an active or trialing plan without it', () => {
    expect(describeMembership(row(), NOW).showFeaturedUpsell).toBe(true);
    const trial = describeMembership(row({ status: 'trialing' }), NOW);
    expect(trial.showFeaturedUpsell).toBe(true);
    expect(trial.statusLabel).toBe('Active, in a trial period');
  });

  it('keeps posting and Featured inside the 14 day grace, with the exact notice', () => {
    const failedAt = new Date(NOW.getTime() - 3 * DAY);
    const view = describeMembership(
      row({ status: 'past_due', featured_addon: true, status_changed_at: failedAt.toISOString() }),
      NOW,
    );
    expect(view.statusLabel).toBe('Payment past due');
    expect(view.featuredOn).toBe(true);
    expect(view.showFeaturedUpsell).toBe(false);
    expect(view.grace).toEqual({
      insideGrace: true,
      title:
        'Your last payment failed. Posting and Featured placement continue until November 8, 2026.',
      body: 'Update your card in Manage billing. Your profile stays verified either way.',
    });
    expect(graceNoticeTitle('November 8, 2026')).toBe(view.grace?.title);
  });

  it('pauses posting and Featured once the grace has passed', () => {
    const failedAt = new Date(NOW.getTime() - 20 * DAY);
    const view = describeMembership(
      row({ status: 'past_due', featured_addon: true, status_changed_at: failedAt.toISOString() }),
      NOW,
    );
    expect(view.featuredOn).toBe(false);
    expect(view.showManageBilling).toBe(true);
    expect(view.grace).toEqual({
      insideGrace: false,
      title: 'Your last payment failed. Posting and Featured placement are paused.',
      body: 'The 14 day grace period ended on October 22, 2026. Update your card in Manage billing and both start again. Your profile stays verified.',
    });
  });

  it('never offers Featured to an organization with an admin comp, and shows its tag', () => {
    const comp = { featured_comped: true, founding_partner: false };
    const view = describeMembership(row(), NOW, comp);
    expect(view.showFeaturedUpsell).toBe(false);
    expect(view.featuredOn).toBe(true);
    expect(view.featuredNote).toBe(
      'Featured placement is complimentary for your organization, so there is nothing to add.',
    );
    // The same membership without the comp is offered the add-on.
    expect(describeMembership(row(), NOW, NO_FEATURED_GRANT).showFeaturedUpsell).toBe(true);
  });

  it('treats a founding partner flag on the organization as Featured on any plan', () => {
    const view = describeMembership(row({ status: 'trialing' }), NOW, {
      featured_comped: false,
      founding_partner: true,
    });
    expect(view).toMatchObject({
      featuredOn: true,
      showFeaturedUpsell: false,
      featuredNote:
        'Featured placement comes with founding partner status, so there is nothing to add.',
    });
  });

  it('keeps a comp Featured with no membership, after it ends and past the grace', () => {
    const comp = { featured_comped: true, founding_partner: false };
    expect(describeMembership(null, NOW, comp)).toMatchObject({
      kind: 'none',
      featuredOn: true,
      showFeaturedUpsell: false,
    });
    expect(describeMembership(row({ status: 'canceled' }), NOW, comp).featuredOn).toBe(true);
    const failedAt = new Date(NOW.getTime() - 20 * DAY);
    const lapsed = describeMembership(
      row({ status: 'past_due', status_changed_at: failedAt.toISOString() }),
      NOW,
      comp,
    );
    expect(lapsed.featuredOn).toBe(true);
    expect(lapsed.grace?.title).toBe('Your last payment failed. Posting is paused.');
  });

  it('offers to join again after a membership ends', () => {
    const view = describeMembership(row({ status: 'canceled', featured_addon: false }), NOW);
    expect(view).toMatchObject({
      kind: 'ended',
      statusLabel: 'Ended',
      renewalDate: null,
      showJoin: true,
      showFeaturedUpsell: false,
    });
  });

  it('words the posts line and the decline message', () => {
    expect(postsLine(1)).toBe('1 post a year');
    expect(postsLine(4)).toBe('4 posts a year');
    expect(FEATURED_DECLINED_MESSAGE).toBe(
      'The card on file was declined or needs authentication. Nothing changed. Update it in Manage billing.',
    );
  });
});

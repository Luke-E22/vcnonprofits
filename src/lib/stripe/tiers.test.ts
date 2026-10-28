import { describe, expect, it } from 'vitest';

import { FEATURED, PAID_TIERS, TIERS, formatPrice, isPaidTier, postsPerYearForTier } from './tiers';

describe('TIERS', () => {
  it('lists the three paid tiers with the posting cadence from SPEC 8.1', () => {
    expect(PAID_TIERS).toEqual(['quarterly', 'monthly', 'weekly']);
    expect(TIERS.quarterly.postsPerYear).toBe(4);
    expect(TIERS.monthly.postsPerYear).toBe(12);
    expect(TIERS.weekly.postsPerYear).toBe(52);
  });

  it('names the env variable for each Price', () => {
    expect(TIERS.quarterly.envName).toBe('STRIPE_PRICE_MEMBER_QUARTERLY');
    expect(TIERS.monthly.envName).toBe('STRIPE_PRICE_MEMBER_MONTHLY');
    expect(TIERS.weekly.envName).toBe('STRIPE_PRICE_MEMBER_WEEKLY');
    expect(FEATURED.envName).toBe('STRIPE_PRICE_FEATURED');
  });

  it('holds no price and uses sentence case names', () => {
    const text = JSON.stringify({ TIERS, FEATURED });
    expect(text).not.toMatch(/\$\d/);
    for (const name of [...PAID_TIERS.map((tier) => TIERS[tier].name), FEATURED.name]) {
      expect(name).toBe(name[0].toUpperCase() + name.slice(1).toLowerCase());
    }
  });
});

describe('postsPerYearForTier', () => {
  it('returns the quota for a paid tier and null for founding or unknown tiers', () => {
    expect(postsPerYearForTier('quarterly')).toBe(4);
    expect(postsPerYearForTier('weekly')).toBe(52);
    expect(postsPerYearForTier('founding')).toBeNull();
    expect(postsPerYearForTier('gold')).toBeNull();
  });
});

describe('isPaidTier', () => {
  it('accepts the three tiers only', () => {
    expect(isPaidTier('monthly')).toBe(true);
    expect(isPaidTier('founding')).toBe(false);
    expect(isPaidTier(4)).toBe(false);
    expect(isPaidTier(undefined)).toBe(false);
  });
});

describe('formatPrice', () => {
  it('writes whole dollars without cents and the cadence in plain words', () => {
    expect(formatPrice(24000, 'usd', { interval: 'year', interval_count: 1 })).toBe('$240 a year');
    expect(formatPrice(2000, 'usd', { interval: 'month' })).toBe('$20 a month');
    expect(formatPrice(500, 'usd', { interval: 'week', interval_count: 1 })).toBe('$5 a week');
  });

  it('keeps cents when the amount has them and commas in thousands', () => {
    expect(formatPrice(250, 'usd', { interval: 'week' })).toBe('$2.50 a week');
    expect(formatPrice(123456, 'usd')).toBe('$1,234.56');
    expect(formatPrice(120000, 'usd', { interval: 'year' })).toBe('$1,200 a year');
  });

  it('describes multi-interval cadences and one-off prices', () => {
    expect(formatPrice(24000, 'usd', { interval: 'year', interval_count: 2 })).toBe(
      '$240 every 2 years',
    );
    expect(formatPrice(24000, 'usd')).toBe('$240');
    expect(formatPrice(24000, 'usd', null)).toBe('$240');
  });

  it('treats zero-decimal currencies as whole units', () => {
    expect(formatPrice(1000, 'jpy', { interval: 'year' })).toBe('¥1,000 a year');
  });

  it('returns null without an amount', () => {
    expect(formatPrice(null, 'usd')).toBeNull();
    expect(formatPrice(undefined, 'usd')).toBeNull();
    expect(formatPrice(Number.NaN, 'usd')).toBeNull();
  });
});

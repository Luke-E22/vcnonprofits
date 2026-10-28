import { describe, expect, it } from 'vitest';

import { getPriceIds, isFeaturedPrice, tierFromPriceId } from './price-ids';
import { PRICE_ENV } from './test-helpers';

describe('getPriceIds', () => {
  it('reads the four ids from the env', () => {
    expect(getPriceIds(PRICE_ENV)).toEqual({
      quarterly: 'price_quarterly',
      monthly: 'price_monthly',
      weekly: 'price_weekly',
      featured: 'price_featured',
    });
  });

  it('returns null for unset and blank entries and trims the rest', () => {
    expect(
      getPriceIds({ STRIPE_PRICE_MEMBER_QUARTERLY: '  price_q ', STRIPE_PRICE_FEATURED: '' }),
    ).toEqual({ quarterly: 'price_q', monthly: null, weekly: null, featured: null });
    expect(getPriceIds({})).toEqual({
      quarterly: null,
      monthly: null,
      weekly: null,
      featured: null,
    });
  });
});

describe('tierFromPriceId', () => {
  it('maps each tier price to its tier', () => {
    expect(tierFromPriceId('price_quarterly', PRICE_ENV)).toBe('quarterly');
    expect(tierFromPriceId('price_monthly', PRICE_ENV)).toBe('monthly');
    expect(tierFromPriceId('price_weekly', PRICE_ENV)).toBe('weekly');
  });

  it('returns null for the Featured price, unknown ids and empty input', () => {
    expect(tierFromPriceId('price_featured', PRICE_ENV)).toBeNull();
    expect(tierFromPriceId('price_other', PRICE_ENV)).toBeNull();
    expect(tierFromPriceId(null, PRICE_ENV)).toBeNull();
    expect(tierFromPriceId('', PRICE_ENV)).toBeNull();
  });

  it('matches nothing when the env is empty', () => {
    expect(tierFromPriceId('price_quarterly', {})).toBeNull();
  });
});

describe('isFeaturedPrice', () => {
  it('is true only for the configured Featured price', () => {
    expect(isFeaturedPrice('price_featured', PRICE_ENV)).toBe(true);
    expect(isFeaturedPrice('price_quarterly', PRICE_ENV)).toBe(false);
    expect(isFeaturedPrice(null, PRICE_ENV)).toBe(false);
    expect(isFeaturedPrice('price_featured', {})).toBe(false);
  });
});

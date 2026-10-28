import { beforeEach, describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';

vi.mock('server-only', () => ({}));

import {
  DISPLAY_PRICE_CACHE_MS,
  clearDisplayPriceCache,
  getDisplayPrices,
  toDisplayPrice,
  type PriceReader,
} from './prices';
import { PRICE_ENV, T0 } from './test-helpers';

type PriceSeed = Partial<Pick<Stripe.Price, 'unit_amount' | 'currency'>> & {
  recurring?: { interval: string; interval_count: number } | null;
};

function fakeReader(prices: Record<string, PriceSeed | Error>) {
  const retrieve = vi.fn(async (id: string) => {
    const seed = prices[id];
    if (!seed) throw new Error(`No such price: ${id}`);
    if (seed instanceof Error) throw seed;
    return {
      id,
      object: 'price',
      unit_amount: 24000,
      currency: 'usd',
      recurring: { interval: 'year', interval_count: 1 },
      ...seed,
    } as unknown as Stripe.Price;
  });
  const reader: PriceReader = { prices: { retrieve } };
  return { reader, retrieve };
}

const ALL = {
  price_quarterly: { unit_amount: 24000 },
  price_monthly: { unit_amount: 48000 },
  price_weekly: { unit_amount: 96000 },
  price_featured: { unit_amount: 50000 },
};

const quiet = { warn: vi.fn() };

beforeEach(() => {
  clearDisplayPriceCache();
  quiet.warn.mockClear();
});

describe('getDisplayPrices', () => {
  it('returns null for every entry when Stripe is not configured', async () => {
    const { reader, retrieve } = fakeReader(ALL);
    void reader;
    const prices = await getDisplayPrices({ stripe: null, env: PRICE_ENV, log: quiet });
    expect(prices).toEqual({ quarterly: null, monthly: null, weekly: null, featured: null });
    expect(retrieve).not.toHaveBeenCalled();
  });

  it('reads each configured Price and formats it, with null for an unset id', async () => {
    const { reader } = fakeReader(ALL);
    const env = { ...PRICE_ENV, STRIPE_PRICE_MEMBER_WEEKLY: undefined };
    const prices = await getDisplayPrices({
      stripe: reader,
      env,
      log: quiet,
      now: () => T0.getTime(),
    });
    expect(prices.quarterly).toEqual({
      key: 'quarterly',
      priceId: 'price_quarterly',
      unitAmount: 24000,
      currency: 'usd',
      interval: 'year',
      intervalCount: 1,
      formatted: '$240 a year',
    });
    expect(prices.monthly?.formatted).toBe('$480 a year');
    expect(prices.featured?.formatted).toBe('$500 a year');
    expect(prices.weekly).toBeNull();
  });

  it('caches a Price for ten minutes and reads it again after', async () => {
    const { reader, retrieve } = fakeReader(ALL);
    const at = T0.getTime();
    await getDisplayPrices({ stripe: reader, env: PRICE_ENV, log: quiet, now: () => at });
    await getDisplayPrices({
      stripe: reader,
      env: PRICE_ENV,
      log: quiet,
      now: () => at + DISPLAY_PRICE_CACHE_MS - 1,
    });
    expect(retrieve).toHaveBeenCalledTimes(4);
    await getDisplayPrices({
      stripe: reader,
      env: PRICE_ENV,
      log: quiet,
      now: () => at + DISPLAY_PRICE_CACHE_MS,
    });
    expect(retrieve).toHaveBeenCalledTimes(8);
  });

  it('returns null for a Price that cannot be read, warns, and tries again next time', async () => {
    const { reader, retrieve } = fakeReader({ ...ALL, price_featured: new Error('No such price') });
    const options = { stripe: reader, env: PRICE_ENV, log: quiet, now: () => T0.getTime() };
    const first = await getDisplayPrices(options);
    expect(first.featured).toBeNull();
    expect(first.quarterly?.formatted).toBe('$240 a year');
    expect(quiet.warn).toHaveBeenCalledTimes(1);
    expect(String(quiet.warn.mock.calls[0][0])).toContain('price_featured');

    await getDisplayPrices(options);
    expect(retrieve.mock.calls.filter(([id]) => id === 'price_featured')).toHaveLength(2);
    expect(retrieve.mock.calls.filter(([id]) => id === 'price_quarterly')).toHaveLength(1);
  });

  it('keeps the amount null when the Price has no fixed amount', async () => {
    const { reader } = fakeReader({ ...ALL, price_quarterly: { unit_amount: null } });
    const prices = await getDisplayPrices({ stripe: reader, env: PRICE_ENV, log: quiet });
    expect(prices.quarterly).toMatchObject({ unitAmount: null, formatted: null });
  });
});

describe('toDisplayPrice', () => {
  it('reads a one-off Price without recurring', () => {
    const price = {
      id: 'price_x',
      unit_amount: 1000,
      currency: 'usd',
      recurring: null,
    } as unknown as Stripe.Price;
    expect(toDisplayPrice('featured', price)).toEqual({
      key: 'featured',
      priceId: 'price_x',
      unitAmount: 1000,
      currency: 'usd',
      interval: null,
      intervalCount: 1,
      formatted: '$10',
    });
  });
});

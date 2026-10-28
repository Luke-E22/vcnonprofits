// Tier data, price ids and live Price objects for the join page and the dashboard (SPEC 5.7: a
// price is never typed into JSX). Server only through client.ts; the pure pieces are re-exported
// from tiers.ts and price-ids.ts, which client code may import directly.

import type Stripe from 'stripe';

import { getStripe } from './client';
import { getPriceIds, type StripePriceEnv } from './price-ids';
import { formatPrice, PRICE_ENV_NAMES, type PriceKey } from './tiers';

export {
  FEATURED,
  PAID_TIERS,
  PRICE_ENV_NAMES,
  TIERS,
  formatPrice,
  isPaidTier,
  postsPerYearForTier,
} from './tiers';
export type { PaidTier, PriceEnvName, PriceKey, PriceRecurring, TierDefinition } from './tiers';
export { getPriceIds, isFeaturedPrice, tierFromPriceId } from './price-ids';
export type { PriceIds, StripePriceEnv } from './price-ids';

export type DisplayPrice = {
  key: PriceKey;
  priceId: string;
  /** In the currency's smallest unit, as Stripe reports it. Null for a Price with no fixed amount. */
  unitAmount: number | null;
  currency: string;
  interval: string | null;
  intervalCount: number;
  /** "$240 a year", or null when the amount is not fixed. */
  formatted: string | null;
};

/** Null per entry when its id is unset or Stripe is not configured: show "Pricing to be confirmed". */
export type DisplayPrices = Record<PriceKey, DisplayPrice | null>;

export const DISPLAY_PRICE_CACHE_MS = 10 * 60 * 1000;

/** The one Stripe call this module makes. */
export type PriceReader = { prices: { retrieve(id: string): Promise<Stripe.Price> } };

type CacheEntry = { value: DisplayPrice; expiresAt: number };
const cache = new Map<string, CacheEntry>();

export function clearDisplayPriceCache(): void {
  cache.clear();
}

export function toDisplayPrice(key: PriceKey, price: Stripe.Price): DisplayPrice {
  return {
    key,
    priceId: price.id,
    unitAmount: price.unit_amount,
    currency: price.currency,
    interval: price.recurring?.interval ?? null,
    intervalCount: price.recurring?.interval_count ?? 1,
    formatted: formatPrice(price.unit_amount, price.currency, price.recurring),
  };
}

export type DisplayPricesOptions = {
  /** Defaults to getStripe(); pass null to behave as unconfigured. */
  stripe?: PriceReader | null;
  env?: StripePriceEnv;
  now?: () => number;
  log?: Pick<Console, 'warn'>;
};

async function readPrice(
  stripe: PriceReader,
  key: PriceKey,
  priceId: string,
  at: number,
  log: Pick<Console, 'warn'>,
): Promise<DisplayPrice | null> {
  const hit = cache.get(priceId);
  if (hit && hit.expiresAt > at) return { ...hit.value, key };
  try {
    const price = await stripe.prices.retrieve(priceId);
    const value = toDisplayPrice(key, price);
    cache.set(priceId, { value, expiresAt: at + DISPLAY_PRICE_CACHE_MS });
    return value;
  } catch (error) {
    // Not cached, so the next request tries again.
    const reason = error instanceof Error ? error.message : 'request failed';
    log.warn(`[stripe] Could not read the ${key} price ${priceId}: ${reason}`);
    return null;
  }
}

/**
 * The Price behind each env id, cached in memory for ten minutes. An unset id, a missing Stripe
 * key or a failed read gives null for that entry, never a made-up number.
 */
export async function getDisplayPrices(options: DisplayPricesOptions = {}): Promise<DisplayPrices> {
  const env = options.env ?? (process.env as StripePriceEnv);
  const stripe = options.stripe === undefined ? getStripe() : options.stripe;
  const at = options.now ? options.now() : Date.now();
  const log = options.log ?? console;
  const ids = getPriceIds(env);
  const keys = Object.keys(PRICE_ENV_NAMES) as PriceKey[];
  const entries = await Promise.all(
    keys.map(async (key): Promise<[PriceKey, DisplayPrice | null]> => {
      const priceId = ids[key];
      if (!priceId || !stripe) return [key, null];
      return [key, await readPrice(stripe, key, priceId, at, log)];
    }),
  );
  return Object.fromEntries(entries) as DisplayPrices;
}

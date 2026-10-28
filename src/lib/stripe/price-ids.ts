// Price ids from the environment (SPEC 11). Pure, so the webhook handlers and their tests read ids
// from an injected env instead of process.env. Unset entries are null: the join page then shows
// "Pricing to be confirmed" and checkout refuses, instead of a guessed number (SPEC 5.7).

import {
  PAID_TIERS,
  PRICE_ENV_NAMES,
  type PaidTier,
  type PriceEnvName,
  type PriceKey,
} from './tiers';

export type StripePriceEnv = Partial<Record<PriceEnvName, string | undefined>>;
export type PriceIds = Record<PriceKey, string | null>;

function read(env: StripePriceEnv, name: PriceEnvName): string | null {
  const value = env[name]?.trim();
  return value ? value : null;
}

export function getPriceIds(env: StripePriceEnv = process.env as StripePriceEnv): PriceIds {
  return {
    quarterly: read(env, PRICE_ENV_NAMES.quarterly),
    monthly: read(env, PRICE_ENV_NAMES.monthly),
    weekly: read(env, PRICE_ENV_NAMES.weekly),
    featured: read(env, PRICE_ENV_NAMES.featured),
  };
}

/** The tier whose Price this is, or null for the Featured price and for unknown ids. */
export function tierFromPriceId(
  priceId: string | null | undefined,
  env?: StripePriceEnv,
): PaidTier | null {
  if (!priceId) return null;
  const ids = getPriceIds(env);
  for (const tier of PAID_TIERS) {
    if (ids[tier] === priceId) return tier;
  }
  return null;
}

export function isFeaturedPrice(priceId: string | null | undefined, env?: StripePriceEnv): boolean {
  if (!priceId) return false;
  const featured = getPriceIds(env).featured;
  return featured !== null && featured === priceId;
}

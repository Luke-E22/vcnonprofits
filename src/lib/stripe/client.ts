// The Stripe client for server code. 'server-only' makes the build fail if the secret key's
// module is ever pulled into a client component.

import 'server-only';

import Stripe from 'stripe';

/**
 * Pinned to the API version this stripe package was built against, so the types describe what
 * the API returns. The type annotation makes tsc fail when the package default moves, which is
 * the moment to read Stripe's changelog and bump this on purpose.
 */
export const STRIPE_API_VERSION: NonNullable<Stripe.StripeConfig['apiVersion']> =
  '2026-09-30.endive';

export type StripeEnv = { STRIPE_SECRET_KEY?: string };

let cached: { key: string; client: Stripe } | null = null;

export function isStripeConfigured(env: StripeEnv = process.env as StripeEnv): boolean {
  return Boolean(env.STRIPE_SECRET_KEY?.trim());
}

/** A Stripe client, or null when STRIPE_SECRET_KEY is not set. One instance per key per process. */
export function getStripe(env: StripeEnv = process.env as StripeEnv): Stripe | null {
  const key = env.STRIPE_SECRET_KEY?.trim();
  if (!key) return null;
  if (cached && cached.key === key) return cached.client;
  const client = new Stripe(key, {
    apiVersion: STRIPE_API_VERSION,
    typescript: true,
    appInfo: { name: 'vcnonprofits.com' },
  });
  cached = { key, client };
  return client;
}

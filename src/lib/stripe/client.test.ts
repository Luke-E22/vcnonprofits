import { describe, expect, it, vi } from 'vitest';
import Stripe from 'stripe';

vi.mock('server-only', () => ({}));

import { STRIPE_API_VERSION, getStripe, isStripeConfigured } from './client';

describe('getStripe', () => {
  it('returns null and reports unconfigured without a secret key', () => {
    expect(getStripe({})).toBeNull();
    expect(getStripe({ STRIPE_SECRET_KEY: '  ' })).toBeNull();
    expect(isStripeConfigured({})).toBe(false);
    expect(isStripeConfigured({ STRIPE_SECRET_KEY: '' })).toBe(false);
  });

  it('returns one Stripe instance per key', () => {
    const first = getStripe({ STRIPE_SECRET_KEY: 'sk_test_one' });
    expect(first).toBeInstanceOf(Stripe);
    expect(getStripe({ STRIPE_SECRET_KEY: 'sk_test_one' })).toBe(first);
    expect(getStripe({ STRIPE_SECRET_KEY: 'sk_test_two' })).not.toBe(first);
    expect(isStripeConfigured({ STRIPE_SECRET_KEY: 'sk_test_one' })).toBe(true);
  });

  it('pins a dated API version', () => {
    expect(STRIPE_API_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}/);
  });
});

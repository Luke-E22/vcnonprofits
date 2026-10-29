// Fixtures for the Donor Match tests. Not part of the public module; index.ts does not export it.

import type { CityOption } from '@/data/cities';
import { emptyVector, type DonorProfile, type MatchVector, type OrgCandidate } from './types';

export function vector(values: Partial<MatchVector>): MatchVector {
  return { ...emptyVector(), ...values };
}

export function makeDonor(overrides: Partial<DonorProfile> = {}): DonorProfile {
  return { vector: emptyVector(), city: null, homeCity: null, countywideBonus: 0, ...overrides };
}

let nextId = 1;

export function makeOrg(overrides: Partial<OrgCandidate> = {}): OrgCandidate {
  const n = nextId++;
  return {
    id: `org-${n}`,
    slug: `org-${n}`,
    name: `Organization ${n}`,
    city_normalized: 'Ventura' satisfies CityOption,
    cities_served: [],
    countywide: false,
    featured_active: false,
    founding_partner: false,
    donor_match_eligible: true,
    irs_status: 'active',
    vector: emptyVector(),
    ...overrides,
  };
}

/**
 * mulberry32: a small seeded generator so random answer sets are reproducible. Math.random is never
 * used in these tests.
 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

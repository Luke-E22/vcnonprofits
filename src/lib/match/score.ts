// Score one organization against a donor profile, exactly as SPEC 6.6.

import { matchCityOf, type CityOption } from '@/data/cities';
import {
  clamp01,
  DEFAULT_MATCH_SETTINGS,
  DIMENSION_GROUPS,
  type DimensionGroup,
  type DimensionKey,
  type DonorProfile,
  type MatchSettings,
  type MatchVector,
  type OrgCandidate,
} from './types';

/** How much each group contributes to the score (SPEC 6.6). The weights sum to 1. */
export const SCORE_WEIGHTS: Readonly<Record<DimensionGroup, number>> = {
  cause: 0.5,
  beneficiary: 0.15,
  giving: 0.15,
  horizon: 0.1,
  size: 0.1,
};

/**
 * Cosine similarity over the given keys. Returns 0 when either side is all zeros over those keys.
 * Inputs are non-negative, so the result is 0 to 1; it is capped at 1 to absorb rounding.
 */
export function cosine(
  a: Readonly<Partial<MatchVector>>,
  b: Readonly<Partial<MatchVector>>,
  keys: readonly DimensionKey[],
): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const key of keys) {
    const x = a[key] ?? 0;
    const y = b[key] ?? 0;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  if (normA === 0 || normB === 0) return 0;
  return Math.min(1, dot / Math.sqrt(normA * normB));
}

/** The cosine of each group, before weighting. Useful for the admin preview. */
export function scoreBreakdown(
  donor: Readonly<DonorProfile>,
  org: Readonly<OrgCandidate>,
): Record<DimensionGroup, number> {
  return {
    cause: cosine(donor.vector, org.vector, DIMENSION_GROUPS.cause),
    beneficiary: cosine(donor.vector, org.vector, DIMENSION_GROUPS.beneficiary),
    giving: cosine(donor.vector, org.vector, DIMENSION_GROUPS.giving),
    horizon: cosine(donor.vector, org.vector, DIMENSION_GROUPS.horizon),
    size: cosine(donor.vector, org.vector, DIMENSION_GROUPS.size),
  };
}

/**
 * Whether an organization serves a quiz city. cities_served wins when the member filled it in;
 * when it is empty (unknown) the organization's own city stands in.
 */
export function servesCity(org: Readonly<OrgCandidate>, city: CityOption): boolean {
  if (org.cities_served.length > 0) {
    return org.cities_served.some((served) => served === city || matchCityOf(served) === city);
  }
  return matchCityOf(org.city_normalized) === city;
}

/** The SPEC 6.6 score, 0 to 1. */
export function scoreOrganization(
  donor: Readonly<DonorProfile>,
  org: Readonly<OrgCandidate>,
  settings: Readonly<MatchSettings> = DEFAULT_MATCH_SETTINGS,
): number {
  const parts = scoreBreakdown(donor, org);
  let score =
    SCORE_WEIGHTS.cause * parts.cause +
    SCORE_WEIGHTS.beneficiary * parts.beneficiary +
    SCORE_WEIGHTS.giving * parts.giving +
    SCORE_WEIGHTS.horizon * parts.horizon +
    SCORE_WEIGHTS.size * parts.size;

  if (donor.city && !org.countywide && !servesCity(org, donor.city)) {
    score *= settings.city_penalty;
  }
  if (donor.countywideBonus > 0 && org.countywide) {
    score += donor.countywideBonus * 0.1;
  }
  return clamp01(score);
}

/** Only donor_match_eligible organizations with an active IRS status are scored (SPEC 6.6). */
export function isEligible(org: Readonly<OrgCandidate>): boolean {
  return org.donor_match_eligible && org.irs_status === 'active';
}

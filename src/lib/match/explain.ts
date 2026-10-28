// The "Why this matched" line (SPEC 5.3): the top two dimensions where the donor and the
// organization overlap, in plain words, joined by a middle dot. Example: "Arts and culture · Countywide".

import { causeLabel } from '@/data/cause-areas';
import {
  CAUSE_DIMENSION_KEYS,
  DIMENSION_KEYS,
  type CauseDimensionKey,
  type DimensionKey,
  type DonorProfile,
  type OrgCandidate,
} from './types';

export const COUNTYWIDE_LABEL = 'Countywide';
export const REASON_SEPARATOR = ' · ';
export const REASON_COUNT = 2;

const CAUSE_PREFIX = 'cause.';

const OTHER_LABELS: Readonly<Record<Exclude<DimensionKey, CauseDimensionKey>, string>> = {
  'beneficiary.children': 'Children and teens',
  'beneficiary.adults_families': 'Adults and families',
  'beneficiary.seniors': 'Seniors',
  'beneficiary.community': 'The whole community',
  'giving.money': 'Giving money',
  'giving.time': 'Giving time',
  'giving.events': 'Showing up to events',
  'horizon.relief': 'Immediate help',
  'horizon.build': 'Long-term change',
  'size.small': 'Small organization',
  'size.established': 'Established organization',
};

/** Plain words for a dimension. Cause labels come from src/data/cause-areas.ts. */
export function dimensionLabel(key: DimensionKey): string {
  if (key.startsWith(CAUSE_PREFIX)) return causeLabel(key.slice(CAUSE_PREFIX.length));
  return OTHER_LABELS[key as keyof typeof OTHER_LABELS];
}

export const DIMENSION_LABELS: Readonly<Record<DimensionKey, string>> = Object.fromEntries(
  DIMENSION_KEYS.map((key) => [key, dimensionLabel(key)]),
) as Record<DimensionKey, string>;

export interface MatchReason {
  key: DimensionKey | 'countywide';
  label: string;
  /** donor value times organization value, 0 to 1. */
  strength: number;
}

/**
 * How strongly "Countywide" applies: 1 when the donor asked for giving across the county and the
 * organization is countywide, 0.5 when the donor named a city and the organization, being
 * countywide, serves it. 0 otherwise.
 */
function countywideStrength(donor: Readonly<DonorProfile>, org: Readonly<OrgCandidate>): number {
  if (!org.countywide) return 0;
  if (donor.countywideBonus > 0) return 1;
  if (donor.city) return 0.5;
  return 0;
}

// Tie order when strengths are equal: cause dimensions, then Countywide, then the rest in bank
// order, so "Arts and culture · Countywide" wins over "Arts and culture · Giving money".
function tieRank(key: MatchReason['key']): number {
  if (key === 'countywide') return CAUSE_DIMENSION_KEYS.length;
  const index = DIMENSION_KEYS.indexOf(key);
  return index < CAUSE_DIMENSION_KEYS.length ? index : index + 1;
}

/** The overlapping dimensions, strongest first. Only dimensions both sides have above 0 count. */
export function matchReasons(
  donor: Readonly<DonorProfile>,
  org: Readonly<OrgCandidate>,
  limit: number = REASON_COUNT,
): MatchReason[] {
  const reasons: MatchReason[] = [];
  for (const key of DIMENSION_KEYS) {
    const strength = (donor.vector[key] ?? 0) * (org.vector[key] ?? 0);
    if (strength > 0) reasons.push({ key, label: dimensionLabel(key), strength });
  }
  const countywide = countywideStrength(donor, org);
  if (countywide > 0) {
    reasons.push({ key: 'countywide', label: COUNTYWIDE_LABEL, strength: countywide });
  }
  reasons.sort((a, b) => b.strength - a.strength || tieRank(a.key) - tieRank(b.key));
  return reasons.slice(0, Math.max(0, limit));
}

/** The "Why this matched" line. Empty when nothing overlaps. */
export function explainMatch(donor: Readonly<DonorProfile>, org: Readonly<OrgCandidate>): string {
  return matchReasons(donor, org)
    .map((reason) => reason.label)
    .join(REASON_SEPARATOR);
}

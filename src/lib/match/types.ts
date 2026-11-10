// Donor Match dimensions, vectors and the shapes the scoring pipeline passes around (SPEC 4, 6.2,
// 6.6). Pure data and helpers. Nothing in src/lib/match touches the network or a database.

import { CAUSE_KEYS as CAUSE_AREA_KEYS, type CauseKey } from '@/data/cause-areas';
import type { CityOption } from '@/data/cities';

/** A cause dimension: a src/data/cause-areas.ts key prefixed "cause.". */
export type CauseDimensionKey = `cause.${CauseKey}`;

/**
 * The ten cause dimensions, derived from cause-areas.ts so the two lists cannot drift. The order is
 * the SPEC 6.2 order, which cause-areas.ts shares. Named apart from that module's CAUSE_KEYS because
 * index.ts re-exports this one.
 */
export const CAUSE_DIMENSION_KEYS: readonly CauseDimensionKey[] = CAUSE_AREA_KEYS.map(
  (key) => `cause.${key}` as const,
);

export const BENEFICIARY_KEYS = [
  'beneficiary.children',
  'beneficiary.adults_families',
  'beneficiary.seniors',
  'beneficiary.community',
] as const;

export const GIVING_KEYS = ['giving.money', 'giving.time', 'giving.events'] as const;

export const HORIZON_KEYS = ['horizon.relief', 'horizon.build'] as const;

export const SIZE_KEYS = ['size.small', 'size.established'] as const;

export type BeneficiaryKey = (typeof BENEFICIARY_KEYS)[number];
export type GivingKey = (typeof GIVING_KEYS)[number];
export type HorizonKey = (typeof HORIZON_KEYS)[number];
export type SizeKey = (typeof SIZE_KEYS)[number];
export type DimensionKey = CauseDimensionKey | BeneficiaryKey | GivingKey | HorizonKey | SizeKey;

/** Every dimension donor and organization vectors share, in SPEC 6.2 order. */
export const DIMENSION_KEYS: readonly DimensionKey[] = [
  ...CAUSE_DIMENSION_KEYS,
  ...BENEFICIARY_KEYS,
  ...GIVING_KEYS,
  ...HORIZON_KEYS,
  ...SIZE_KEYS,
];

/** The five groups the donor vector is normalized by and the score is weighted by. */
export const DIMENSION_GROUPS = {
  cause: CAUSE_DIMENSION_KEYS,
  beneficiary: BENEFICIARY_KEYS,
  giving: GIVING_KEYS,
  horizon: HORIZON_KEYS,
  size: SIZE_KEYS,
} as const;

export type DimensionGroup = keyof typeof DIMENSION_GROUPS;

export const DIMENSION_GROUP_NAMES = [
  'cause',
  'beneficiary',
  'giving',
  'horizon',
  'size',
] as const satisfies readonly DimensionGroup[];

/** A vector over every dimension, each value 0 to 1. */
export type MatchVector = Record<DimensionKey, number>;

const DIMENSION_KEY_SET: ReadonlySet<string> = new Set(DIMENSION_KEYS);

export function isDimensionKey(value: unknown): value is DimensionKey {
  return typeof value === 'string' && DIMENSION_KEY_SET.has(value);
}

/** The group a dimension key belongs to: "cause.youth" is in "cause". */
export function dimensionGroupOf(key: DimensionKey): DimensionGroup {
  return key.slice(0, key.indexOf('.')) as DimensionGroup;
}

/** Clamp a number to 0..1. Non-finite input becomes 0. */
export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** A vector with every dimension set to 0. */
export function emptyVector(): MatchVector {
  const vector = {} as MatchVector;
  for (const key of DIMENSION_KEYS) vector[key] = 0;
  return vector;
}

/**
 * Coerce loose input (a partial vector, or the jsonb stored in organizations.match_vector) into a
 * complete vector: every dimension present, each value clamped to 0..1, unknown keys and non-numbers
 * dropped. Group scaling is a separate step; see normalizeGroups in donor.ts.
 */
export function normalizeVector(input: unknown): MatchVector {
  const vector = emptyVector();
  if (!input || typeof input !== 'object') return vector;
  const record = input as Record<string, unknown>;
  for (const key of DIMENSION_KEYS) {
    const value = record[key];
    if (typeof value === 'number') vector[key] = clamp01(value);
  }
  return vector;
}

/** What the quiz answers reduce to before scoring (SPEC 6.6). */
export interface DonorProfile {
  vector: MatchVector;
  /**
   * Set only when q1 was my_city ("Near where I live") and the city question (q2) named a county
   * option. Outside the county, or any other q1 answer, leaves it null.
   */
  city: CityOption | null;
  /**
   * The county option the donor named in the city question (q2), whatever q1 is. Outside the
   * county, or a version 1 answer set without q2, leaves it null. Scoring never reads it; result
   * assembly does, to decide which Featured organizations may take a slot (featuredReaches in
   * assemble.ts). Luke, October 28, 2026.
   */
  homeCity: CityOption | null;
  /** Sum of the countywide bonus options chosen; 0.2 each from "Across the county" and "A plan for the whole county". */
  countywideBonus: number;
}

/** The slice of an organizations row that scoring needs (SPEC 4). */
export interface OrgCandidate {
  id: string;
  slug: string;
  name: string;
  city_normalized: string | null;
  /** Member-editable. Empty means unknown, and city_normalized stands in. */
  cities_served: string[];
  countywide: boolean;
  /** Featured with an active membership, a founding partner, or an admin comp (SPEC 8.2). */
  featured_active: boolean;
  founding_partner: boolean;
  donor_match_eligible: boolean;
  /** 'active' | 'revoked' | 'unknown' */
  irs_status: string;
  /**
   * A claimed, verified profile (SPEC 5.10). It only breaks ties in the ranking (rankScored), never
   * changes a score. Left out, it counts as false.
   */
  verified?: boolean;
  /**
   * The profile has a website or a Donate link, so a donor can do something with this match. It
   * only breaks ties in the ranking (rankScored), never changes a score. Left out, it counts as
   * false.
   */
  can_act?: boolean;
  vector: MatchVector;
}

/** The settings.match.* tunables (SPEC 4). */
export interface MatchSettings {
  results_count: number;
  featured_max_slots: number;
  featured_min_score: number;
  city_penalty: number;
}

export const DEFAULT_MATCH_SETTINGS: Readonly<MatchSettings> = {
  results_count: 3,
  featured_max_slots: 2,
  featured_min_score: 0.3,
  city_penalty: 0.5,
};

/** Question id to option id, as stored in quiz_results.answers. */
export type Answers = Record<string, string>;

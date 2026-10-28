// The NTEE major group letter table from SPEC 6.4, as data: the seed weights an organization's
// Donor Match vector starts from, keyed by the first letter of its NTEE code. The letters, their
// IRS names and nteeMajorGroup() live in src/data/irs-codes.ts; this file adds only the weights.
// src/lib/match/vectors.ts turns a row into a vector.

import type { CauseKey } from '@/data/cause-areas';
import { nteeMajorGroup, type NteeMajorGroup } from '@/data/irs-codes';

export type NteeBeneficiaryKey = 'children' | 'adults_families' | 'seniors' | 'community';
export type NteeHorizonKey = 'relief' | 'build';

export interface NteeSeedGroup {
  /** The NTEE major group letter, A to Z, as irs-codes.ts lists them. */
  letter: NteeMajorGroup;
  /** Seed weights for the cause.* dimensions, by cause-areas.ts key. */
  cause: Partial<Record<CauseKey, number>>;
  /** Seed weights for the beneficiary.* dimensions. */
  beneficiary: Partial<Record<NteeBeneficiaryKey, number>>;
  /** Seed weights for the horizon.* dimensions. */
  horizon: Partial<Record<NteeHorizonKey, number>>;
  /** False for T (philanthropy and grantmaking): private foundations and grantmakers are not matched. */
  donorMatchEligible: boolean;
}

/** The row SPEC 6.4 gives Z "Unknown". A blank or unrecognized code takes it too; see nteeSeedGroupOrUnknown. */
export const UNKNOWN_NTEE_GROUP: NteeMajorGroup = 'Z';

const HEALTH = {
  cause: { health: 1, basic_needs: 0.4 },
  beneficiary: { adults_families: 0.6 },
  horizon: { relief: 0.6 },
} as const;

const CIVIC = {
  cause: { community_civic: 1 },
  beneficiary: { community: 0.8 },
  horizon: { build: 0.6 },
} as const;

const EMPLOYMENT = {
  cause: { economic_opportunity: 1, community_civic: 0.3 },
  beneficiary: { adults_families: 0.7 },
  horizon: { build: 0.9 },
} as const;

const BASIC_NEEDS = {
  cause: { basic_needs: 1 },
  beneficiary: { adults_families: 0.7 },
  horizon: { relief: 0.9 },
} as const;

const YOUTH = {
  cause: { youth: 1 },
  beneficiary: { children: 0.9 },
  horizon: { build: 0.6 },
} as const;

const SAFETY = {
  cause: { community_civic: 0.7 },
  beneficiary: { community: 0.7 },
  horizon: { relief: 0.5 },
} as const;

const OTHER = {
  cause: { community_civic: 0.4 },
  beneficiary: { community: 0.5 },
  horizon: { build: 0.5 },
} as const;

/** Every NTEE major group, A to Z, with the seed weights SPEC 6.4 assigns to it. */
export const NTEE_SEED_GROUPS: readonly NteeSeedGroup[] = [
  {
    letter: 'A',
    cause: { arts_culture: 1, education: 0.3, youth: 0.3 },
    beneficiary: { community: 0.6, children: 0.4 },
    horizon: { build: 0.8 },
    donorMatchEligible: true,
  },
  {
    letter: 'B',
    cause: { education: 1, youth: 0.6 },
    beneficiary: { children: 0.7 },
    horizon: { build: 0.9 },
    donorMatchEligible: true,
  },
  {
    letter: 'C',
    cause: { environment: 1 },
    beneficiary: { community: 0.8 },
    horizon: { build: 0.7 },
    donorMatchEligible: true,
  },
  {
    letter: 'D',
    cause: { animals: 1 },
    beneficiary: { community: 0.8 },
    horizon: { build: 0.7 },
    donorMatchEligible: true,
  },
  { letter: 'E', ...HEALTH, donorMatchEligible: true },
  { letter: 'F', ...HEALTH, donorMatchEligible: true },
  { letter: 'G', ...HEALTH, donorMatchEligible: true },
  { letter: 'H', ...HEALTH, donorMatchEligible: true },
  { letter: 'I', ...CIVIC, donorMatchEligible: true },
  { letter: 'J', ...EMPLOYMENT, donorMatchEligible: true },
  { letter: 'K', ...BASIC_NEEDS, donorMatchEligible: true },
  { letter: 'L', ...BASIC_NEEDS, donorMatchEligible: true },
  { letter: 'M', ...SAFETY, donorMatchEligible: true },
  { letter: 'N', ...YOUTH, donorMatchEligible: true },
  { letter: 'O', ...YOUTH, donorMatchEligible: true },
  { letter: 'P', ...BASIC_NEEDS, donorMatchEligible: true },
  { letter: 'Q', ...SAFETY, donorMatchEligible: true },
  { letter: 'R', ...CIVIC, donorMatchEligible: true },
  { letter: 'S', ...EMPLOYMENT, donorMatchEligible: true },
  { letter: 'T', cause: {}, beneficiary: {}, horizon: {}, donorMatchEligible: false },
  { letter: 'U', ...OTHER, donorMatchEligible: true },
  { letter: 'V', ...OTHER, donorMatchEligible: true },
  { letter: 'W', ...CIVIC, donorMatchEligible: true },
  {
    letter: 'X',
    cause: { community_civic: 0.5, basic_needs: 0.3 },
    beneficiary: { community: 0.7 },
    horizon: { relief: 0.5 },
    donorMatchEligible: true,
  },
  { letter: 'Y', ...OTHER, donorMatchEligible: true },
  { letter: 'Z', ...OTHER, donorMatchEligible: true },
];

/** The same table keyed by letter. */
export const NTEE_SEED_MAP: Readonly<Record<NteeMajorGroup, NteeSeedGroup>> = Object.fromEntries(
  NTEE_SEED_GROUPS.map((group) => [group.letter, group]),
) as Record<NteeMajorGroup, NteeSeedGroup>;

/** The seed row for an NTEE code, or null when the code has no usable major group letter. */
export function nteeSeedGroupFor(code: string | null | undefined): NteeSeedGroup | null {
  const letter = nteeMajorGroup(code);
  return letter ? NTEE_SEED_MAP[letter] : null;
}

/**
 * The seed row for an NTEE code, with the Z "Unknown" row standing in for a blank or unrecognized
 * code. About 28% of the Ventura County rows in the October 2026 IRS file carry no NTEE code; with
 * the Z row they still have a vector and can surface, as SPEC 6.1 asks (nothing is a hard filter).
 */
export function nteeSeedGroupOrUnknown(code: string | null | undefined): NteeSeedGroup {
  return nteeSeedGroupFor(code) ?? NTEE_SEED_MAP[UNKNOWN_NTEE_GROUP];
}

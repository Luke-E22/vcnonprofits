// Seed organization vectors from NTEE codes and revenue (SPEC 6.4), plus the founding partners.

import { CAUSE_KEYS as CAUSE_AREA_KEYS, type CauseKey } from '@/data/cause-areas';
import {
  FORM_990N_FILING_REQ_CODE,
  GRANTMAKING_NTEE_GROUP,
  nteeMajorGroup,
} from '@/data/irs-codes';
import { nteeSeedGroupOrUnknown } from '@/data/ntee-map';
import { emptyVector, type MatchVector } from './types';

/** Revenue at or above this is an established organization; below it is small (SPEC 6.4). */
export const ESTABLISHED_REVENUE_THRESHOLD = 1_000_000;

/** Default giving weights for every seeded organization. time and events are member-editable. */
export const SEED_GIVING: Readonly<
  Pick<MatchVector, 'giving.money' | 'giving.time' | 'giving.events'>
> = {
  'giving.money': 1,
  'giving.time': 0.5,
  'giving.events': 0.5,
};

export type SizeWeights = Pick<MatchVector, 'size.small' | 'size.established'>;

/**
 * size.small and size.established from revenue: small under $1M, established at or over it (SPEC
 * 6.4 says over; exactly $1M counts as established here), both 0.5 when revenue is unknown.
 */
export function sizeFromRevenue(revenueAmount: number | null | undefined): SizeWeights {
  if (typeof revenueAmount !== 'number' || !Number.isFinite(revenueAmount)) {
    return { 'size.small': 0.5, 'size.established': 0.5 };
  }
  return revenueAmount < ESTABLISHED_REVENUE_THRESHOLD
    ? { 'size.small': 1, 'size.established': 0 }
    : { 'size.small': 0, 'size.established': 1 };
}

/**
 * Size when revenue is not reported. IRS filing requirement code 02 means the organization files a
 * Form 990-N, which the IRS allows only below $50,000 of income, so it is small; SPEC 7.3 puts the
 * same organizations in the "Small organization" band. Any other code leaves both at 0.5.
 */
export function sizeFromFilingRequirement(filingReqCode: string | null | undefined): SizeWeights {
  return (filingReqCode ?? '').trim() === FORM_990N_FILING_REQ_CODE
    ? { 'size.small': 1, 'size.established': 0 }
    : { 'size.small': 0.5, 'size.established': 0.5 };
}

/** Size from revenue when it is reported, otherwise from the filing requirement code. */
export function seedSize(
  revenueAmount: number | null | undefined,
  filingReqCode?: string | null,
): SizeWeights {
  if (typeof revenueAmount === 'number' && Number.isFinite(revenueAmount)) {
    return sizeFromRevenue(revenueAmount);
  }
  return sizeFromFilingRequirement(filingReqCode);
}

/**
 * The starting vector for an organization. A blank or unrecognized NTEE code takes the Z "Unknown"
 * row of SPEC 6.4 (community_civic 0.4, community 0.5, build 0.5), the weakest row in the table, so
 * an organization the IRS never classified still has a vector and can surface. Giving is the seed
 * default; size comes from revenue, or from the filing requirement code when revenue is missing.
 */
export function seedVectorFromNtee(
  nteeCode: string | null | undefined,
  revenueAmount: number | null | undefined,
  filingReqCode?: string | null,
): MatchVector {
  const vector = emptyVector();
  const group = nteeSeedGroupOrUnknown(nteeCode);
  for (const [key, weight] of Object.entries(group.cause)) {
    vector[`cause.${key as CauseKey}`] = weight;
  }
  for (const [key, weight] of Object.entries(group.beneficiary)) {
    vector[`beneficiary.${key as keyof typeof group.beneficiary}`] = weight;
  }
  for (const [key, weight] of Object.entries(group.horizon)) {
    vector[`horizon.${key as keyof typeof group.horizon}`] = weight;
  }
  Object.assign(vector, SEED_GIVING, seedSize(revenueAmount, filingReqCode));
  return vector;
}

/** A cause joins organizations.cause_areas when its seed weight reaches this. */
export const CAUSE_AREA_MIN_WEIGHT = 0.5;

/**
 * Cause area keys for organizations.cause_areas: every cause at or above CAUSE_AREA_MIN_WEIGHT, or
 * the single strongest cause when none reaches it, so every seeded organization with any cause
 * weight shows up under a Directory cause filter. A blank or unrecognized code, or the IRS's own
 * Z (unknown) classification, says nothing about what the organization does, so it lists no cause
 * area in the Directory; Donor Match still scores it with the Z row through seedVectorFromNtee.
 * T has no cause weights and lists nothing.
 */
export function causeAreasFromNtee(nteeCode: string | null | undefined): CauseKey[] {
  const letter = nteeMajorGroup(nteeCode);
  if (!letter || letter === 'Z') return [];
  const group = nteeSeedGroupOrUnknown(nteeCode);
  const weightOf = (key: CauseKey): number => group.cause[key] ?? 0;
  const strong = CAUSE_AREA_KEYS.filter((key) => weightOf(key) >= CAUSE_AREA_MIN_WEIGHT);
  if (strong.length > 0) return strong;
  const best = CAUSE_AREA_KEYS.reduce<CauseKey | null>(
    (top, key) => (weightOf(key) > (top ? weightOf(top) : 0) ? key : top),
    null,
  );
  return best ? [best] : [];
}

/** NTEE major group T: philanthropy and grantmaking. Not matched (SPEC 6.4). */
export function isGrantmakerNtee(nteeCode: string | null | undefined): boolean {
  return nteeMajorGroup(nteeCode) === GRANTMAKING_NTEE_GROUP;
}

/**
 * EIN digits, no dash. SPEC 6.4 marks the New West Symphony EIN [CONFIRM]. This value was read from
 * the October 2026 IRS EO BMF row for NEW WEST SYMPHONY ASSOCIATION, Thousand Oaks, and still waits
 * for Luke's confirmation. Nothing in this module writes it anywhere; the seed script owns that.
 */
export const NEW_WEST_SYMPHONY_EIN = '770406042';

/** From SPEC 6.4: 39-2204612. */
export const STARTUP_VENTURA_EIN = '392204612';

/**
 * Serra Cross Conservancy, Ventura: the third founding partner, Luke's decision of October 28,
 * 2026 (SPEC 6.4 names only the first two). EIN 20-8615264, read from the October 2026 IRS EO BMF
 * row for SERRA CROSS CONSERVANCY. It is Featured only for donors in Ventura (featuredReaches in
 * assemble.ts, FOUNDING_PARTNER_REACH in src/lib/irs/run-import.ts).
 */
export const SERRA_CROSS_CONSERVANCY_EIN = '208615264';

/**
 * Founding partner size inputs, read from the IRS EO BMF, October 2026, by EIN. New West Symphony
 * reports REVENUE_AMT 1916153. Startup Ventura's FILING_REQ_CD is 02 (Form 990-N), so it reports no
 * revenue amount. SPEC 6.4 lists no size for either; the sizes below come from seedSize, the same
 * path the seed script uses, not from typed literals.
 */
export const NEW_WEST_SYMPHONY_REVENUE_AMOUNT = 1_916_153;
export const STARTUP_VENTURA_REVENUE_AMOUNT: number | null = null;
export const STARTUP_VENTURA_FILING_REQ_CODE: string = FORM_990N_FILING_REQ_CODE;

/**
 * The founding partner vectors, keyed by EIN: the SPEC 6.4 weights for New West Symphony and
 * Startup Ventura (dimensions SPEC leaves out are 0), and the IRS seed for Serra Cross
 * Conservancy.
 */
export const FOUNDING_PARTNER_VECTORS: Readonly<Record<string, MatchVector>> = {
  [NEW_WEST_SYMPHONY_EIN]: {
    ...emptyVector(),
    'cause.arts_culture': 1,
    'cause.education': 0.7,
    'cause.youth': 0.7,
    'cause.community_civic': 0.3,
    'beneficiary.children': 0.6,
    'beneficiary.community': 0.7,
    'giving.events': 1,
    'giving.money': 1,
    'giving.time': 0.4,
    'horizon.build': 0.8,
    'horizon.relief': 0.1,
    ...seedSize(NEW_WEST_SYMPHONY_REVENUE_AMOUNT),
  },
  [STARTUP_VENTURA_EIN]: {
    ...emptyVector(),
    'cause.economic_opportunity': 1,
    'cause.education': 0.6,
    'cause.youth': 0.4,
    'cause.community_civic': 0.5,
    'beneficiary.adults_families': 0.8,
    'beneficiary.community': 0.6,
    'giving.money': 1,
    'giving.time': 0.7,
    'giving.events': 0.7,
    'horizon.build': 1,
    'horizon.relief': 0.1,
    ...seedSize(STARTUP_VENTURA_REVENUE_AMOUNT, STARTUP_VENTURA_FILING_REQ_CODE),
  },
  // Serra Cross Conservancy has no SPEC 6.4 vector. This is its IRS seed, the vector the import
  // gives it from the October 2026 file: NTEE A80, REVENUE_AMT 0, FILING_REQ_CD 02 (Form 990-N).
  // Luke can tune it later.
  [SERRA_CROSS_CONSERVANCY_EIN]: seedVectorFromNtee('A80', 0, '02'),
};

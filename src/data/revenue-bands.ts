// Revenue bands for organizations.revenue_band (SPEC 4) and the Directory Size filter (SPEC 5.4).
//
// The band comes from REVENUE_AMT in the IRS EO BMF, which the IRS defines as the amount from
// Form 990, Part I, line 12 or Form 990-EZ, Part I, line 9. Organizations that file neither have no
// amount. When the amount is absent but FILING_REQ_CD is 02, the IRS code itself says income is
// under $50,000, so the organization is a small organization. Anything else stays null and the
// UI shows "Revenue unknown", never a guess (SPEC 7.3).

import { FORM_990N_FILING_REQ_CODE } from '@/data/irs-codes';

export const REVENUE_BANDS = [
  'Small organization',
  'Under $250K',
  '$250K to $1M',
  '$1M to $5M',
  '$5M to $10M',
  'Over $10M',
] as const;

export type RevenueBand = (typeof REVENUE_BANDS)[number];

/** Under this amount an organization is a "Small organization" (SPEC 7.3). */
export const SMALL_ORGANIZATION_LIMIT = 50_000;

/**
 * Band thresholds. Each band runs from its lower bound up to, but not including, the next band's
 * lower bound; "Over $10M" starts at exactly $10,000,000.
 */
const BAND_LOWER_BOUNDS: readonly { band: RevenueBand; from: number }[] = [
  { band: 'Over $10M', from: 10_000_000 },
  { band: '$5M to $10M', from: 5_000_000 },
  { band: '$1M to $5M', from: 1_000_000 },
  { band: '$250K to $1M', from: 250_000 },
  { band: 'Under $250K', from: SMALL_ORGANIZATION_LIMIT },
];

export function isRevenueBand(value: unknown): value is RevenueBand {
  return typeof value === 'string' && (REVENUE_BANDS as readonly string[]).includes(value);
}

/**
 * The revenue band for an amount and the IRS filing requirement code.
 * - amount present and under $50,000 (including a negative amount): 'Small organization'
 * - amount present: the matching band
 * - amount absent and FILING_REQ_CD 02 (Form 990-N): 'Small organization'
 * - otherwise null, which the UI shows as "Revenue unknown"
 */
export function revenueBand(
  revenueAmount: number | null | undefined,
  filingReqCode?: string | null,
): RevenueBand | null {
  if (typeof revenueAmount === 'number' && Number.isFinite(revenueAmount)) {
    for (const { band, from } of BAND_LOWER_BOUNDS) {
      if (revenueAmount >= from) return band;
    }
    return 'Small organization';
  }
  if ((filingReqCode ?? '').trim() === FORM_990N_FILING_REQ_CODE) return 'Small organization';
  return null;
}

/**
 * The metadata label OrgCard and the profile show: "Revenue $1M to $5M", "Small organization"
 * unchanged, "Revenue unknown" for null.
 */
export function revenueBandLabel(band: RevenueBand | null | undefined): string {
  if (!band) return 'Revenue unknown';
  if (band === 'Small organization') return band;
  return `Revenue ${band.charAt(0).toLowerCase()}${band.slice(1)}`;
}

export interface SizeFilterOption {
  /** URL-safe value for the Directory's ?size= query parameter. */
  value: string;
  label: string;
  band: RevenueBand;
}

/** The Directory Size filter, one option per band in ascending order. */
export const sizeFilterOptions: readonly SizeFilterOption[] = [
  { value: 'small', label: 'Small organization', band: 'Small organization' },
  { value: 'under-250k', label: 'Under $250K', band: 'Under $250K' },
  { value: '250k-1m', label: '$250K to $1M', band: '$250K to $1M' },
  { value: '1m-5m', label: '$1M to $5M', band: '$1M to $5M' },
  { value: '5m-10m', label: '$5M to $10M', band: '$5M to $10M' },
  { value: 'over-10m', label: 'Over $10M', band: 'Over $10M' },
];

/** The band for a Size filter value, or null when the value is not one of the options. */
export function revenueBandForSizeFilter(value: string | null | undefined): RevenueBand | null {
  return sizeFilterOptions.find((option) => option.value === value)?.band ?? null;
}
